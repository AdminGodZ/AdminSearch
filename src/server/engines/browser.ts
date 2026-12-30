// Real-browser lane for the few places that only answer a genuine browser:
// - DuckDuckGo's image, video and news feeds check a value the search page's
//   own script computes in the rendering engine; an HTTP client cannot
//   produce it and a headless browser is turned away. The lane loads the
//   search page and hands back the response the page itself received.
// - Bing answers searches properly only with the cookies of a browser visit.
//   The lane opens its home page and hands back those cookies.
// Pages load in a regular Chromium, on a virtual display where the host has
// no screen. No script is injected and no value a page reads is replaced,
// with one exception the owner asked for: the browser does not announce that
// a program controls it (`navigator.webdriver`), which Bing answers with a
// check made for people.
//
// The lane is opt-in through ENGINE_BROWSER_PATH (the container image sets
// it). The browser starts on first use, serves a few tabs at a time, and
// exits after a quiet period so an idle app holds no browser in memory.
//
// Containment. Containers rarely allow Chromium's own sandbox, so the
// browser is kept on a short leash instead: it resolves no host other than
// the engines' (a resolver rule for the whole process), every request a tab
// makes is checked against the hosts of its own engine before it leaves
// (redirects included), and it starts with a minimal environment that holds
// none of the app's configuration.

import { type ChildProcess, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

import { type EngineFetchOptions, engineFetch } from "./http.ts";
import type {
  EngineHttpRequest,
  EngineHttpResponse,
  EngineId,
} from "./types.ts";

/**
 * The hosts whose pages the lane opens, each with the domain its tab may
 * load from.
 */
const SITES = new Map([
  ["duckduckgo.com", "duckduckgo.com"],
  ["www.bing.com", "bing.com"],
]);
/** How long a page's scripts may set cookies after the page has arrived. */
const COOKIE_SETTLE_MS = 500;
const DEFAULT_TIMEOUT_MS = 5_000;
const LAUNCH_TIMEOUT_MS = 15_000;
const DEFAULT_IDLE_MS = 60_000;
/** The longest a timer can wait; Node fires anything above it at once. */
const MAX_IDLE_MS = 2 ** 31 - 1;
const CLOSE_GRACE_MS = 3_000;
/** How long a finished or abandoned tab may take to confirm it is gone. */
const TAB_CLEANUP_MS = 2_000;
const PROFILE_PREFIX = "adminsearch-browser-";
const STALE_PROFILE_MS = 60 * 60_000;
const MAX_TABS = 2;
/** Feeds are a few hundred kilobytes; anything far larger is refused. */
const MAX_ENCODED_BYTES = 2 * 1024 * 1024;
const MAX_BODY_CHARS = 4 * 1024 * 1024;
// What the browser itself may keep of one response and of a whole tab.
const MAX_DECODED_BYTES = 4 * 1024 * 1024;
const MAX_BUFFERED_BYTES = 32 * 1024 * 1024;
/** Backstop for one protocol message (a base64 body plus its envelope). */
const MAX_FRAME_CHARS = 24 * 1024 * 1024;
const WINDOW = { width: 1366, height: 768 };

type Env = Record<string, string | undefined>;

type CdpMessage = {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message?: string };
  sessionId?: string;
};

type CdpListener = (message: CdpMessage) => void;

export type LaneBrowser = {
  send(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
  ): Promise<Record<string, unknown>>;
  listen(sessionId: string, listener: CdpListener): () => void;
  /** Asks the browser to exit, then kills it after a grace period. */
  close(): void;
  /** Ends the browser at once; pending commands are rejected. */
  kill(): void;
  /**
   * Calls the listener once, as soon as the browser can no longer be used
   * (which is before its process is gone). Returns a function that removes
   * the listener again.
   */
  onClose(listener: () => void): () => void;
  /** Resolves once the browser process is gone. */
  closed: Promise<void>;
};

export type BrowserLaneConfig = {
  /** Chromium or Chrome executable. */
  executable: string;
  /** Xvfb executable; needed when the host has no display. */
  xvfb?: string;
  /** Skip Chromium's own sandbox (required for most containers). */
  noSandbox: boolean;
  idleMs: number;
  /** Extra command-line switches, for tuning without a code change. */
  extraArgs: string[];
};

/** Reads the lane's settings from the environment; undefined when off. */
export function browserLaneConfig(
  env: Env = process.env,
): BrowserLaneConfig | undefined {
  const executable = env.ENGINE_BROWSER_PATH?.trim();

  if (!executable) {
    return undefined;
  }

  const idleMs = Number(env.ENGINE_BROWSER_IDLE_MS);

  return {
    executable,
    xvfb: env.ENGINE_BROWSER_XVFB?.trim() || undefined,
    noSandbox: env.ENGINE_BROWSER_NO_SANDBOX === "1",
    idleMs:
      Number.isFinite(idleMs) && idleMs > 0
        ? Math.min(idleMs, MAX_IDLE_MS)
        : DEFAULT_IDLE_MS,
    extraArgs: env.ENGINE_BROWSER_ARGS?.split(/\s+/u).filter(Boolean) ?? [],
  };
}

// On globalThis like the engine registries: the app can load this module
// more than once and must still run a single browser.
const laneKey = Symbol.for("adminsearch.browser-lane");
type LaneGlobal = typeof globalThis & {
  [laneKey]?: { available?: boolean; lane?: BrowserLane };
};

function laneState() {
  const store = globalThis as LaneGlobal;
  store[laneKey] ??= {};
  return store[laneKey];
}

/** True when a browser is configured and its executable exists. */
export function browserLaneAvailable() {
  const state = laneState();

  if (state.available === undefined) {
    const config = browserLaneConfig();
    state.available = Boolean(config && existsSync(config.executable));
  }

  return state.available;
}

/** Only for tests: set or forget the cached availability check. */
export function resetBrowserLaneAvailability(value?: boolean) {
  laneState().available = value;
}

/** True for https URLs on the engine's domain or one of its subdomains. */
export function isLaneUrl(
  value: string | URL | undefined | null,
  domain: string,
) {
  const url = typeof value === "string" ? URL.parse(value) : value;

  return Boolean(
    url &&
      url.protocol === "https:" &&
      url.port === "" &&
      !url.username &&
      !url.password &&
      (url.hostname === domain || url.hostname.endsWith(`.${domain}`)),
  );
}

function waitForExit(child: ChildProcess) {
  return new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }

    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
}

function delay(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref();
  });
}

function removeProfile(path: string) {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 2 });
  } catch {
    // Left for the sweep at the next start.
  }
}

/** Removes profiles a crashed or killed earlier run left behind. */
function sweepStaleProfiles() {
  try {
    const root = tmpdir();
    const cutoff = Date.now() - STALE_PROFILE_MS;

    for (const name of readdirSync(root)) {
      if (!name.startsWith(PROFILE_PREFIX)) continue;
      const path = join(root, name);
      if (statSync(path).mtimeMs < cutoff) removeProfile(path);
    }
  } catch {
    // Housekeeping only.
  }
}

/**
 * What the browser and the display get to see of the app's environment:
 * nothing but the search path, locale and time zone. Connection strings and
 * other settings of the app stay out of a process that runs page scripts.
 */
function childEnv(extra: Record<string, string>) {
  const env: Record<string, string> = {};

  for (const name of ["PATH", "LANG", "LC_ALL", "TZ"]) {
    const value = process.env[name];
    if (value) env[name] = value;
  }

  return { ...env, ...extra } as NodeJS.ProcessEnv;
}

/**
 * Starts Xvfb on a free display and resolves to its number. `onSpawn` gets
 * the process at once, so the caller can end it while it is still starting.
 */
async function startDisplay(
  xvfb: string,
  onSpawn: (child: ChildProcess) => void,
) {
  try {
    // Xvfb only creates its socket directory when it runs as root.
    mkdirSync("/tmp/.X11-unix", { recursive: true, mode: 0o1777 });
  } catch {
    // It then falls back to an abstract socket.
  }

  const child = spawn(
    xvfb,
    [
      "-displayfd",
      "3",
      "-screen",
      "0",
      `${WINDOW.width}x${WINDOW.height}x24`,
      "-nolisten",
      "tcp",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe"], env: childEnv({}) },
  );
  onSpawn(child);

  return new Promise<string>((resolve, reject) => {
    let text = "";
    const timer = setTimeout(
      () => reject(new Error("virtual display did not start")),
      LAUNCH_TIMEOUT_MS,
    );
    const fail = (error: Error) => {
      clearTimeout(timer);
      reject(error);
    };

    child.once("error", fail);
    child.once("exit", () => fail(new Error("virtual display exited")));
    child.stdio[3]?.on("data", (chunk: Buffer) => {
      text += chunk.toString("latin1");

      if (text.includes("\n")) {
        clearTimeout(timer);
        resolve(`:${text.trim()}`);
      }
    });
  });
}

/**
 * Starts the browser and speaks the DevTools protocol over a private pipe
 * (no listening debug port).
 */
async function launchBrowser(config: BrowserLaneConfig): Promise<LaneBrowser> {
  sweepStaleProfiles();
  // One cleanup covers everything started so far, whichever step fails.
  const started: { profile?: string; display?: ChildProcess } = {};
  const discard = () => {
    started.display?.kill("SIGKILL");
    if (started.profile) removeProfile(started.profile);
  };
  // Until connectBrowser watches for it, a parent that exits must not leave
  // a starting display or a profile behind either.
  process.once("exit", discard);

  try {
    const profile = mkdtempSync(join(tmpdir(), PROFILE_PREFIX));
    started.profile = profile;
    const inherited = process.env.DISPLAY;
    const display =
      process.platform === "linux" && !inherited && config.xvfb
        ? await startDisplay(config.xvfb, (child) => {
            started.display = child;
          })
        : inherited;
    const args = [
      `--user-data-dir=${profile}`,
      "--remote-debugging-pipe",
      `--window-size=${WINDOW.width},${WINDOW.height}`,
      // The whole process resolves the engines' hosts and nothing else.
      `--host-resolver-rules=${[
        "MAP * ~NOTFOUND",
        ...[...SITES.values()].flatMap((domain) => [
          `EXCLUDE ${domain}`,
          `EXCLUDE *.${domain}`,
        ]),
      ].join(", ")}`,
      // The debugging pipe would otherwise set `navigator.webdriver`.
      "--disable-blink-features=AutomationControlled",
      "--no-first-run",
      "--no-default-browser-check",
      // No traffic of its own: an idle app must be able to sleep.
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--disable-default-apps",
      "--disable-dev-shm-usage",
      "--mute-audio",
      "--password-store=basic",
      "--lang=en-US",
      "--disk-cache-size=16777216",
      // Resource limits only; none of these changes what a page can observe
      // about the rendering engine. Measured: about 320 MB while it runs.
      "--renderer-process-limit=1",
      "--disable-extensions",
      "--disable-gpu",
      "--disable-features=SpareRendererForSitePerProcess,Translate,MediaRouter,OptimizationHints,BackForwardCache",
      ...config.extraArgs,
      "about:blank",
    ];

    if (config.noSandbox) {
      args.unshift("--no-sandbox");
    }

    const child = spawn(config.executable, args, {
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
      env: childEnv({
        ...(display ? { DISPLAY: display } : {}),
        // Everything the browser writes stays in its throwaway profile, so
        // a read-only container with a writable temp directory is enough.
        HOME: profile,
        XDG_CONFIG_HOME: join(profile, ".config"),
        XDG_CACHE_HOME: join(profile, ".cache"),
      }),
    });

    return await connectBrowser(child, discard);
  } catch (error) {
    discard();
    throw error;
  } finally {
    process.removeListener("exit", discard);
  }
}

/**
 * Wires the protocol pipe of a started browser (descriptor 3 to it, 4 from
 * it). `discard` removes what was created for it once it is gone.
 */
export async function connectBrowser(
  child: ChildProcess,
  discard: () => void,
): Promise<LaneBrowser> {
  // Listens for the process's error event before anything can throw: Node
  // emits it even for a process it never started, and nobody else would.
  const exited = waitForExit(child);
  // Without free file descriptors a process gets no pipes at all.
  const toBrowser = child.stdio?.[3] as Writable | undefined;
  const fromBrowser = child.stdio?.[4];

  if (!toBrowser || !fromBrowser) {
    throw new Error("browser did not start");
  }

  const pending = new Map<
    number,
    {
      sessionId?: string;
      resolve: (value: Record<string, unknown>) => void;
      reject: (error: Error) => void;
    }
  >();
  const listeners = new Map<string, Set<CdpListener>>();
  const closeListeners = new Set<() => void>();
  const decoder = new StringDecoder("utf8");
  let nextId = 0;
  let buffered = "";
  let dead = false;

  const cleanup = () => {
    if (dead) return;
    dead = true;

    for (const waiter of pending.values()) {
      waiter.reject(new Error("browser exited"));
    }

    pending.clear();
    buffered = "";

    for (const listener of [...closeListeners]) listener();

    closeListeners.clear();
    listeners.clear();
    discard();
    // Child processes of a killed browser can still write for a moment.
    setTimeout(discard, 2_000).unref();
  };
  const kill = () => {
    child.kill("SIGKILL");
    cleanup();
  };

  // A parent that exits must not leave a browser behind.
  process.once("exit", kill);
  const closed = exited.then(() => {
    process.removeListener("exit", kill);
    cleanup();
  });

  // A broken pipe leaves a browser nobody can talk to.
  toBrowser.on("error", kill);
  fromBrowser.on("error", kill);
  fromBrowser.on("data", (chunk: Buffer) => {
    if (dead) return;
    // The decoder keeps a character that is split across two chunks whole.
    buffered += decoder.write(chunk);

    for (;;) {
      const end = buffered.indexOf("\0");

      // The limit holds for a message that is still arriving and for one
      // that just became complete: neither is parsed.
      if ((end < 0 ? buffered.length : end) > MAX_FRAME_CHARS) {
        kill();
        break;
      }

      if (end < 0) break;

      const raw = buffered.slice(0, end);
      buffered = buffered.slice(end + 1);
      let message: CdpMessage;

      try {
        message = JSON.parse(raw) as CdpMessage;
      } catch {
        continue;
      }

      if (message.id !== undefined) {
        const waiter = pending.get(message.id);
        pending.delete(message.id);

        if (message.error) {
          waiter?.reject(new Error(message.error.message ?? "protocol error"));
        } else {
          waiter?.resolve(message.result ?? {});
        }
      } else if (message.sessionId) {
        for (const listener of listeners.get(message.sessionId) ?? []) {
          listener(message);
        }
      } else if (message.method === "Target.detachedFromTarget") {
        // A closed tab never answers what it was asked before.
        for (const [id, waiter] of pending) {
          if (waiter.sessionId !== message.params?.sessionId) continue;
          pending.delete(id);
          waiter.reject(new Error("browser tab closed"));
        }
      }
    }
  });

  const browser: LaneBrowser = {
    send(method, params = {}, sessionId) {
      if (dead) {
        return Promise.reject(new Error("browser exited"));
      }

      return new Promise((resolve, reject) => {
        nextId += 1;
        pending.set(nextId, { resolve, reject, sessionId });
        toBrowser.write(
          `${JSON.stringify({ id: nextId, method, params, sessionId })}\0`,
        );
      });
    },
    listen(sessionId, listener) {
      const set = listeners.get(sessionId) ?? new Set();
      set.add(listener);
      listeners.set(sessionId, set);
      return () => {
        set.delete(listener);
        if (!set.size) listeners.delete(sessionId);
      };
    },
    close() {
      if (dead) return;
      // Ask first so the browser can end its own child processes.
      browser.send("Browser.close").catch(() => undefined);
      const timer = setTimeout(kill, CLOSE_GRACE_MS);
      timer.unref();
      void closed.then(() => clearTimeout(timer));
    },
    kill,
    onClose(listener) {
      if (dead) {
        listener();
        return () => undefined;
      }

      closeListeners.add(listener);
      return () => {
        closeListeners.delete(listener);
      };
    },
    closed,
  };

  // The first answer proves the pipe works and the browser is up.
  let timer: NodeJS.Timeout | undefined;

  try {
    await Promise.race([
      browser.send("Browser.getVersion"),
      closed.then(() => {
        throw new Error("browser exited during startup");
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("browser did not start")),
          LAUNCH_TIMEOUT_MS,
        );
      }),
    ]);
  } catch (error) {
    kill();
    throw error;
  } finally {
    clearTimeout(timer);
  }

  return browser;
}

function abortError(signal: AbortSignal) {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The operation was aborted", "AbortError");
}

function toHeaders(raw: unknown) {
  const headers = new Headers();

  if (raw && typeof raw === "object") {
    for (const [name, value] of Object.entries(raw)) {
      try {
        // Repeated headers arrive joined by newlines.
        headers.set(name, String(value).replaceAll("\n", ", "));
      } catch {
        // A header fetch() would refuse is not worth failing the page for.
      }
    }
  }

  return headers;
}

type NetworkResponse = {
  url: string;
  status: number;
  headers: unknown;
};

/** The parts of the lane a page load needs; replaceable in tests. */
export type BrowserLaneOptions = {
  config?: BrowserLaneConfig;
  launch?: (config: BrowserLaneConfig) => Promise<LaneBrowser>;
  /** Grace period for a tab to confirm it is closed. */
  tabCleanupMs?: number;
};

export class BrowserLane {
  readonly #config: BrowserLaneConfig;
  readonly #launch: (config: BrowserLaneConfig) => Promise<LaneBrowser>;
  readonly #tabCleanupMs: number;
  #browser?: Promise<LaneBrowser>;
  #idleTimer?: NodeJS.Timeout;
  #active = 0;
  readonly #queue: (() => void)[] = [];

  constructor(options: BrowserLaneOptions = {}) {
    const config = options.config ?? browserLaneConfig();

    if (!config) {
      throw new Error("browser lane is not configured");
    }

    this.#config = config;
    this.#launch = options.launch ?? launchBrowser;
    this.#tabCleanupMs = options.tabCleanupMs ?? TAB_CLEANUP_MS;
  }

  /** Starts the browser unless it is already running or starting. */
  #ensure() {
    if (!this.#browser) {
      const launching = this.#launch(this.#config);
      this.#browser = launching;
      launching.then(
        (browser) => {
          // A browser that crashed or was killed is replaced by the next
          // request, without waiting for its process to be gone.
          browser.onClose(() => {
            if (this.#browser === launching) this.#browser = undefined;
          });
        },
        () => {
          if (this.#browser === launching) this.#browser = undefined;
        },
      );
    }

    return this.#browser;
  }

  async #acquire(signal: AbortSignal) {
    if (this.#active < MAX_TABS) {
      this.#active += 1;
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const grant = () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      };
      const onAbort = () => {
        const index = this.#queue.indexOf(grant);
        if (index >= 0) this.#queue.splice(index, 1);
        reject(abortError(signal));
      };

      signal.addEventListener("abort", onAbort, { once: true });
      this.#queue.push(grant);
    });
  }

  #release() {
    const next = this.#queue.shift();

    if (next) {
      // The slot passes straight to the next waiter.
      next();
      return;
    }

    this.#active -= 1;

    if (this.#active === 0) {
      clearTimeout(this.#idleTimer);
      this.#idleTimer = setTimeout(
        () => void this.close(),
        this.#config.idleMs,
      );
      this.#idleTimer.unref();
    }
  }

  /** Stops the browser; the next request starts a new one. */
  async close() {
    clearTimeout(this.#idleTimer);
    const current = this.#browser;
    this.#browser = undefined;

    if (current) {
      const browser = await current.catch(() => undefined);
      browser?.close();
      await browser?.closed;
    }
  }

  /**
   * Opens `request.url` in a new tab and resolves to the response the page
   * received for `request.browser.capture`, or to the page itself when
   * nothing is to be captured. A main document that is not a
   * plain 200 (the engine's challenge page) is returned as it is, so the
   * engine's own block detection sees it.
   */
  async fetch(
    request: EngineHttpRequest,
    options: EngineFetchOptions = {},
  ): Promise<EngineHttpResponse> {
    const plan = request.browser;
    const target = URL.parse(request.url);

    if (!plan || request.method !== "GET" || !target) {
      throw new Error("not a browser request");
    }

    const domain = SITES.get(target.hostname);

    if (!domain || !isLaneUrl(target, domain)) {
      throw new Error(`browser lane does not open ${target.hostname}`);
    }

    const timeout = AbortSignal.timeout(
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    const signal = options.signal
      ? AbortSignal.any([options.signal, timeout])
      : timeout;
    signal.throwIfAborted();
    clearTimeout(this.#idleTimer);
    // Started before waiting for a slot and never tied to one request's
    // deadline: a cold start that outlives this request serves the next one.
    const started = this.#ensure();
    let startFailed = false;
    started.catch(() => {
      startFailed = true;
    });
    await this.#acquire(signal);
    let tab:
      | { browser: LaneBrowser; work: Promise<EngineHttpResponse> }
      | undefined;

    try {
      // Asked again now: the browser may have been replaced while queued.
      // A start this request saw fail is its answer; the next request tries
      // again.
      const browser = await raceAbort(
        startFailed ? started : this.#ensure(),
        signal,
      );
      const work = loadAndCapture(browser, target, domain, plan, signal);
      tab = { browser, work };
      return await raceAbort(work, signal);
    } finally {
      // The slot stays taken until the tab is confirmed gone; a caller that
      // gave up has already been answered by then.
      void this.#retire(tab).then(() => this.#release());
    }
  }

  /**
   * Waits for a tab's work to unwind (it closes its own tab). A browser
   * that does not get there in time is not trusted any more and is killed,
   * which unwinds the work at once.
   */
  async #retire(
    tab:
      | { browser: LaneBrowser; work: Promise<EngineHttpResponse> }
      | undefined,
  ) {
    if (!tab) return;
    const settled = tab.work.then(
      () => true,
      () => true,
    );
    const inTime = await Promise.race([
      settled,
      delay(this.#tabCleanupMs).then(() => false),
    ]);

    if (!inTime) {
      tab.browser.kill();
      await settled;
    }
  }
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal) {
  if (signal.aborted) {
    promise.catch(() => undefined);
    return Promise.reject(abortError(signal));
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/**
 * Reads a response in the page with a size limit, so an oversized answer
 * is dropped while it streams instead of after it was buffered. A redirect
 * is an error: the answer must come from the address that was asked.
 */
function refetchExpression(url: string) {
  return `(async () => {
  const response = await fetch(${JSON.stringify(url)}, { credentials: "include", redirect: "error" });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    body += decoder.decode(value, { stream: true });
    if (body.length > ${MAX_BODY_CHARS}) {
      await reader.cancel();
      throw new Error("response too large");
    }
  }
  return JSON.stringify({ status: response.status, body: body + decoder.decode() });
})()`;
}

async function loadAndCapture(
  browser: LaneBrowser,
  target: URL,
  domain: string,
  plan: NonNullable<EngineHttpRequest["browser"]>,
  signal: AbortSignal,
): Promise<EngineHttpResponse> {
  // Filled in by protocol events while the page loads.
  const page: {
    targetId?: string;
    mainRequestId?: string;
    wanted?: { requestId: string; response: NetworkResponse };
    /** Decoded bytes of the wanted response so far. */
    received: number;
    failure?: Error;
    wake?: () => void;
    /** Settles the command in flight once the page has failed. */
    interrupt?: (error: Error) => void;
    stopListening?: () => void;
  } = { received: 0 };
  const sizes = new Map<string, number>();
  const blocked = new Set(plan.blockHosts ?? []);
  const fail = (error: Error) => {
    page.failure ??= error;
    page.wake?.();
    page.interrupt?.(error);
  };
  const onAbort = () => fail(abortError(signal));
  // Waiting for an event must end when the browser dies or the caller
  // leaves, not only when the next event arrives.
  signal.addEventListener("abort", onAbort, { once: true });
  const stopWatching = browser.onClose(() => fail(new Error("browser exited")));
  const check = () => {
    if (page.failure) throw page.failure;
    signal.throwIfAborted();
  };

  try {
    check();
    const created = (await browser.send("Target.createTarget", {
      url: "about:blank",
    })) as { targetId: string };
    page.targetId = created.targetId;
    check();
    const { sessionId } = (await browser.send("Target.attachToTarget", {
      targetId: created.targetId,
      flatten: true,
    })) as { sessionId: string };
    check();
    const send = (method: string, params?: Record<string, unknown>) =>
      browser.send(method, params, sessionId);
    // Some commands answer only when the site does. A failure or an abort
    // ends the wait, so that a slow site costs this tab and not the whole
    // browser, which another request may be using.
    const ask = (method: string, params?: Record<string, unknown>) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        page.interrupt = reject;
        send(method, params).then(resolve, reject);
      });

    page.stopListening = browser.listen(sessionId, ({ method, params }) => {
      const requestId = params?.requestId as string | undefined;

      if (method === "Fetch.requestPaused" && requestId) {
        // Every request of the tab passes here before it leaves, redirects
        // included: the engine's own https hosts go on, the rest is dropped.
        const url = URL.parse(
          String((params?.request as { url?: unknown })?.url),
        );
        const allowed =
          isLaneUrl(url, domain) && !blocked.has(url?.hostname ?? "");
        send(
          allowed ? "Fetch.continueRequest" : "Fetch.failRequest",
          allowed
            ? { requestId }
            : { requestId, errorReason: "BlockedByClient" },
        ).catch(() => undefined);
        return;
      }

      if (method === "Network.responseReceived" && requestId) {
        const response = params?.response as NetworkResponse;
        const url = URL.parse(response.url);

        if (params?.type === "Document" && page.mainRequestId === undefined) {
          page.mainRequestId = requestId;

          if (!isLaneUrl(url, domain) || url?.hostname !== target.hostname) {
            fail(new Error("browser left the search site"));
          } else if (response.status !== 200 || plan.capture === undefined) {
            page.wanted = { requestId, response };
          }
        } else if (
          !page.wanted &&
          isLaneUrl(url, domain) &&
          url?.hostname === target.hostname &&
          url.pathname === plan.capture
        ) {
          page.wanted = { requestId, response };
        }
      } else if (method === "Network.dataReceived" && requestId) {
        // Counted while it arrives: a small compressed answer can unpack
        // into a very large one.
        if (requestId === page.wanted?.requestId) {
          page.received += Number(params?.dataLength) || 0;

          if (page.received > MAX_DECODED_BYTES) {
            fail(new Error("browser response too large"));
          }
        }
      } else if (method === "Network.loadingFinished" && requestId) {
        sizes.set(requestId, Number(params?.encodedDataLength) || 0);
      } else if (method === "Network.loadingFailed" && requestId) {
        if (
          requestId === page.mainRequestId ||
          requestId === page.wanted?.requestId ||
          page.mainRequestId === undefined
        ) {
          fail(new Error("browser request failed"));
        }
      } else if (method === "Inspector.targetCrashed") {
        fail(new Error("browser tab crashed"));
      }

      page.wake?.();
    });

    // The browser keeps no more of a response than the lane would accept.
    await send("Network.enable", {
      maxResourceBufferSize: MAX_DECODED_BYTES,
      maxTotalBufferSize: MAX_BUFFERED_BYTES,
    });
    await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    check();
    const navigation = (await ask("Page.navigate", {
      url: target.href,
    })) as { errorText?: string };

    if (navigation.errorText) {
      throw new Error("browser could not load the page");
    }

    while (!(page.wanted && sizes.has(page.wanted.requestId))) {
      check();
      await new Promise<void>((resolve) => {
        page.wake = resolve;
      });
    }

    check();
    const captured = page.wanted;

    if ((sizes.get(captured.requestId) ?? 0) > MAX_ENCODED_BYTES) {
      throw new Error("browser response too large");
    }

    const { body, base64Encoded } = (await send("Network.getResponseBody", {
      requestId: captured.requestId,
    })) as { body: string; base64Encoded: boolean };
    check();
    const text = base64Encoded
      ? Buffer.from(body, "base64").toString("utf8")
      : body;

    if (text.length > MAX_BODY_CHARS) {
      throw new Error("browser response too large");
    }

    let response: EngineHttpResponse = {
      status: captured.response.status,
      url: captured.response.url,
      headers: toHeaders(captured.response.headers),
      body: text,
    };

    // A later page or another filter: the page repeats its own request with
    // the changed parameters, as it does when a person scrolls or filters.
    if (
      plan.refetch &&
      captured.requestId !== page.mainRequestId &&
      response.status === 200
    ) {
      const url = new URL(response.url);

      for (const [name, value] of Object.entries(plan.refetch)) {
        url.searchParams.set(name, value);
      }

      const evaluated = (await ask("Runtime.evaluate", {
        expression: refetchExpression(url.href),
        awaitPromise: true,
        returnByValue: true,
      })) as { result?: { value?: unknown }; exceptionDetails?: unknown };
      check();

      if (evaluated.exceptionDetails) {
        throw new Error("browser request failed");
      }

      const again = JSON.parse(String(evaluated.result?.value)) as {
        status: number;
        body: string;
      };
      response = {
        status: again.status,
        url: url.href,
        headers: new Headers(),
        body: again.body,
      };
    }

    if (plan.cookies) {
      await delay(COOKIE_SETTLE_MS);
      check();
      const { cookies } = (await send("Network.getCookies", {
        urls: [target.href],
      })) as { cookies: { name: string; value: string }[] };
      check();
      response.cookies = Object.fromEntries(
        cookies.map(({ name, value }) => [name, value]),
      );
    }

    return response;
  } finally {
    signal.removeEventListener("abort", onAbort);
    stopWatching();
    page.stopListening?.();

    // The caller's slot is released only after this: the tab must be gone.
    // A browser that cannot confirm that is ended, which closes every tab;
    // ending it also rejects this command, so the wait cannot hang.
    if (page.targetId) {
      await browser
        .send("Target.closeTarget", { targetId: page.targetId })
        .then((result) => {
          if (result.success === false) throw new Error("tab still open");
        })
        .catch(() => browser.kill());
    }
  }
}

/** Process-wide lane; the browser behind it starts on first use. */
function getBrowserLane() {
  const state = laneState();
  state.lane ??= new BrowserLane();
  return state.lane;
}

/**
 * Drop-in for `engineFetch` that sends requests marked with `browser`
 * through the lane and everything else over plain HTTP.
 */
export function engineFetchWithBrowser(
  engine: EngineId,
  request: EngineHttpRequest,
  options: EngineFetchOptions = {},
): Promise<EngineHttpResponse> {
  return request.browser
    ? getBrowserLane().fetch(request, options)
    : engineFetch(engine, request, options);
}
