// Real-browser lane for the few pages that only answer a genuine browser.
// DuckDuckGo's image, video and news feeds check a value the search page's
// own script computes in the rendering engine, and Google first sends a page
// whose script checks the browser; an HTTP client cannot answer either and a
// headless browser is turned away. The lane loads the search page in an
// unmodified Chromium (on a virtual display where the host has no screen)
// and hands back the response the page itself received. Nothing is injected
// or rewritten: the page runs exactly as it does for a person. The one
// switch that a person's browser does not have keeps Chromium from
// announcing that a program controls it, which Google answers with a
// CAPTCHA.
//
// The lane is opt-in through ENGINE_BROWSER_PATH (the container image sets
// it). The browser starts on first use, serves a few tabs at a time, and
// exits after a quiet period so an idle app holds no browser in memory.
//
// Containment. Containers rarely allow Chromium's own sandbox, so the
// browser is kept on a short leash instead: it resolves no hosts other than
// the engines' (a resolver rule for the whole process), every request a tab
// makes is checked against its own engine's hosts before it leaves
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
import { connect } from "node:net";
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

type LaneSite = {
  /** Tabs open only pages on this host. */
  host: string;
  /** Hosts its pages may load from, "*." for all subdomains. */
  loads: string[];
  /** A name of the same servers that only has IPv6 addresses. */
  ipv6Name?: string;
};

/**
 * The sites the lane serves. Google's pages also ask for thumbnails, ads and
 * usage reports on other hosts; the results need none of them.
 */
const SITES: LaneSite[] = [
  { host: "duckduckgo.com", loads: ["duckduckgo.com", "*.duckduckgo.com"] },
  {
    host: "www.google.com",
    loads: ["www.google.com", "www.gstatic.com", "fonts.gstatic.com"],
    // A hosting service's shared IPv4 address gets poor results from the
    // second search on: "swiss franc history" lists Swiss airlines and
    // hotels. Over IPv6 they are right, but the browser changes to IPv4 on
    // its own when it moves to HTTP/3 (measured 2026-12).
    ipv6Name: "ipv6.google.com",
  },
];
/**
 * How long a connection over IPv6 may take before the browser starts without.
 * It takes 20 ms, but right after the app has started also more than a second.
 */
const IPV6_TIMEOUT_MS = 4_000;
const DEFAULT_TIMEOUT_MS = 5_000;
const LAUNCH_TIMEOUT_MS = 15_000;
/**
 * Long enough to read a few results between two searches: a start takes
 * about a second, and Google checks every new browser once.
 */
const DEFAULT_IDLE_MS = 10 * 60_000;
/**
 * How long a page that is not the expected one may take to load the next.
 * Google's check needs about 300 ms.
 */
const CHECK_PAGE_MS = 2_500;
/** The longest a timer can wait; Node fires anything above it at once. */
const MAX_IDLE_MS = 2 ** 31 - 1;
const CLOSE_GRACE_MS = 3_000;
/** How long a finished or abandoned tab may take to confirm it is gone. */
const TAB_CLEANUP_MS = 2_000;
const PROFILE_PREFIX = "adminsearch-browser-";
const STALE_PROFILE_MS = 60 * 60_000;
const MAX_TABS = 2;
/**
 * Tabs that are still read after their page has been returned. They do not
 * keep other requests waiting; the oldest one is given up for a new one.
 */
const MAX_TAILS = 3;
/** Google's AI takes one to six seconds to write an answer. */
const TAIL_MS = 15_000;
/** How long a page may take to ask for what it announced. */
const LATER_REQUEST_MS = 5_000;
/** What a page can do without is not waited for any longer. */
const FURTHER_MS = 500;
const SETTLE_MS = 50;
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

type LaneTab = { targetId: string; sessionId: string };

/** What a tab goes on reading after its page has been returned. */
type LaneTail = {
  text: ReadableStream<string>;
  stop(): void;
  /** Resolves when nothing more is read. The tab is closed then. */
  ended: Promise<void>;
  closed: Promise<void>;
};

type LaneAnswer = { response: EngineHttpResponse; tail?: LaneTail };

/** The browser is `new` until it has loaded its first page for a search. */
export type BrowserLaneState = "stopped" | "starting" | "new" | "ready";

export type LaneBrowser = {
  /** Set when the browser reaches some sites over IPv6 only. */
  needsIpv6?: boolean;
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

/** True for https URLs on the hosts that pages of `site` may load from. */
export function isLaneUrl(
  value: string | URL | undefined | null,
  site: string,
) {
  const url = typeof value === "string" ? URL.parse(value) : value;
  const loads = SITES.find(({ host }) => host === site)?.loads ?? [];

  return Boolean(
    url &&
      url.protocol === "https:" &&
      url.port === "" &&
      !url.username &&
      !url.password &&
      loads.some((host) =>
        host.startsWith("*.")
          ? url.hostname.endsWith(host.slice(1))
          : url.hostname === host,
      ),
  );
}

/**
 * What the browser may look up: the hosts of the lane's sites, and nothing
 * else. The sites in `overIpv6` are only looked up by their IPv6 name.
 */
export function resolverRules(overIpv6: readonly LaneSite[] = []) {
  const pinned = new Set(overIpv6.map(({ host }) => host));

  return [
    ...overIpv6.map(({ host, ipv6Name }) => `MAP ${host} ${ipv6Name}`),
    "MAP * ~NOTFOUND",
    ...SITES.flatMap(({ loads }) => loads)
      .filter((host) => !pinned.has(host))
      .map((host) => `EXCLUDE ${host}`),
  ].join(", ");
}

/** The sites with an IPv6 name that this machine can reach over IPv6. */
export async function sitesOverIpv6(
  canConnect: (host: string) => Promise<boolean> = connectsOverIpv6,
) {
  const reachable = await Promise.all(
    SITES.map(({ ipv6Name }) => (ipv6Name ? canConnect(ipv6Name) : false)),
  );
  return SITES.filter((_, index) => reachable[index]);
}

function connectsOverIpv6(host: string) {
  return new Promise<boolean>((resolve) => {
    const socket = connect({ host, port: 443, family: 6 });
    const finish = (connected: boolean) => {
      socket.destroy();
      resolve(connected);
    };

    socket.setTimeout(IPV6_TIMEOUT_MS, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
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
    const [display, overIpv6] = await Promise.all([
      process.platform === "linux" && !inherited && config.xvfb
        ? startDisplay(config.xvfb, (child) => {
            started.display = child;
          })
        : inherited,
      sitesOverIpv6(),
    ]);
    const args = [
      `--user-data-dir=${profile}`,
      "--remote-debugging-pipe",
      `--window-size=${WINDOW.width},${WINDOW.height}`,
      `--host-resolver-rules=${resolverRules(overIpv6)}`,
      // Without it the browser tells every page that a program controls it.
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
      // about the rendering engine. Measured: about 500 MB while it runs.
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

    const browser = await connectBrowser(child, discard);
    browser.needsIpv6 = overIpv6.length > 0;
    return browser;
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

/** The page's own address could not be reached at all. */
class UnreachableError extends Error {}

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
  #running = false;
  #hasLoadedPage = false;
  #active = 0;
  /** An empty tab for the next request. */
  #ready?: { browser: LaneBrowser; tab: Promise<LaneTab | undefined> };
  #keepsReady = false;
  readonly #tails = new Set<LaneTail>();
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
          this.#running = this.#browser === launching;
          this.#prepareTab();
          // A browser that crashed or was killed is replaced by the next
          // request, without waiting for its process to be gone.
          browser.onClose(() => {
            if (this.#browser === launching) this.#forget();
          });
        },
        () => {
          if (this.#browser === launching) this.#forget();
        },
      );
    }

    return this.#browser;
  }

  #forget() {
    this.#browser = undefined;
    this.#running = false;
    this.#hasLoadedPage = false;
    this.#ready = undefined;
  }

  /**
   * Opens a tab ahead of the next request, which saves it 150 ms or more.
   * Only while no other tab is open: that keeps the number of tabs and does
   * not slow down a page that is loading or put it in the background.
   */
  #prepareTab() {
    if (!this.#keepsReady) return;
    this.#browser?.then(
      (browser) => {
        if (this.#isIdle() && this.#running && !this.#ready) {
          this.#ready = {
            browser,
            tab: openTab(browser).catch(() => undefined),
          };
        }
      },
      () => undefined,
    );
  }

  async #takeTab(browser: LaneBrowser) {
    const ready = this.#ready;
    this.#ready = undefined;
    return (
      (ready?.browser === browser ? await ready.tab : undefined) ??
      (await openTab(browser))
    );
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
    this.#rest();
  }

  #isIdle() {
    return this.#active === 0 && this.#tails.size === 0;
  }

  /** Called when a tab is done; the last one makes the browser idle. */
  #rest() {
    if (!this.#isIdle()) return;
    this.#startIdleTimer();
    this.#prepareTab();
  }

  #follow(browser: LaneBrowser, tail: LaneTail) {
    this.#tails.add(tail);

    if (this.#tails.size > MAX_TAILS) {
      const [oldest] = this.#tails;
      oldest?.stop();
    }

    void tail.ended
      .then(() => this.#retire({ browser, work: tail.closed }))
      .then(() => {
        this.#tails.delete(tail);
        this.#rest();
      });
  }

  #startIdleTimer() {
    clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => void this.close(), this.#config.idleMs);
    this.#idleTimer.unref();
  }

  /** What a request would find. */
  get state(): BrowserLaneState {
    if (!this.#browser) return "stopped";
    if (!this.#running) return "starting";
    return this.#hasLoadedPage ? "ready" : "new";
  }

  /** Starts the browser ahead of a request that is likely to come. */
  warmUp() {
    this.#keepsReady = true;
    // A failure is reported to the request that needs the browser.
    this.#ensure().catch(() => undefined);

    if (this.#isIdle()) this.#startIdleTimer();
  }

  /** Stops the browser; the next request starts a new one. */
  async close() {
    clearTimeout(this.#idleTimer);
    const current = this.#browser;
    this.#forget();

    if (current) {
      const browser = await current.catch(() => undefined);
      browser?.close();
      await browser?.closed;
    }
  }

  /**
   * Opens `request.url` in a new tab and resolves to the response the page
   * received for `request.browser.capture`, or to the page itself. A main
   * document that is not a plain 200 (the engine's challenge page) is
   * returned as it is, so the engine's own block detection sees it.
   *
   * With `request.browser.more` the tab may stay open for a while after
   * that, for what the response then has as `more`.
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

    const site = SITES.find(({ host }) => host === target.hostname);

    if (!site || !isLaneUrl(target, site.host)) {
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
    // Pages are asked for with every search, feeds only now and then.
    if (plan.document !== undefined) this.#keepsReady = true;
    // Started before waiting for a slot and never tied to one request's
    // deadline: a cold start that outlives this request serves the next one.
    const started = this.#ensure();
    let startFailed = false;
    started.catch(() => {
      startFailed = true;
    });
    await this.#acquire(signal);
    let tab: { browser: LaneBrowser; work: Promise<LaneAnswer> } | undefined;

    try {
      // Asked again now: the browser may have been replaced while queued.
      // A start this request saw fail is its answer; the next request tries
      // again.
      const browser = await raceAbort(
        startFailed ? started : this.#ensure(),
        signal,
      );
      const work = this.#takeTab(browser).then((opened) =>
        loadAndCapture(browser, opened, target, plan, signal),
      );
      tab = { browser, work };
      const { response, tail } = await raceAbort(work, signal);

      if (plan.document !== undefined && response.status === 200) {
        this.#hasLoadedPage = true;
      }

      if (!tail) return response;

      this.#follow(browser, tail);
      return { ...response, more: tail.text };
    } catch (error) {
      const browser = tab?.browser;
      tab?.work
        .then(({ tail }) => {
          if (!tail || !browser) return;
          // Nobody is left to read on.
          this.#follow(browser, tail);
          tail.stop();
        })
        .catch(() => undefined);

      // The network may have lost IPv6 since the browser started. The next
      // one starts with what is there then.
      if (error instanceof UnreachableError && tab?.browser.needsIpv6) {
        tab.browser.kill();
      }

      throw error;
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
    tab: { browser: LaneBrowser; work: Promise<unknown> } | undefined,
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

/**
 * Opens an empty tab. It reports what it loads, and every request it makes
 * waits for loadAndCapture to let it pass.
 */
async function openTab(browser: LaneBrowser): Promise<LaneTab> {
  const { targetId } = (await browser.send("Target.createTarget", {
    url: "about:blank",
  })) as { targetId: string };

  try {
    const { sessionId } = (await browser.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    })) as { sessionId: string };
    await Promise.all([
      // The browser keeps no more of a response than the lane would accept.
      browser.send(
        "Network.enable",
        {
          maxResourceBufferSize: MAX_DECODED_BYTES,
          maxTotalBufferSize: MAX_BUFFERED_BYTES,
        },
        sessionId,
      ),
      browser.send(
        "Fetch.enable",
        { patterns: [{ urlPattern: "*" }] },
        sessionId,
      ),
    ]);
    return { targetId, sessionId };
  } catch (error) {
    await closeTab(browser, targetId);
    throw error;
  }
}

/**
 * Resolves when the tab is gone. A browser that cannot confirm that is
 * ended, which closes every tab; ending it also rejects this command, so the
 * wait cannot hang.
 */
async function closeTab(browser: LaneBrowser, targetId: string) {
  await browser
    .send("Target.closeTarget", { targetId })
    .then((result) => {
      if (result.success === false) throw new Error("tab still open");
    })
    .catch(() => browser.kill());
}

/** Puts a response together while it arrives, and finds `until` in it. */
function createPageStream(until?: string) {
  const decoder = new TextDecoder();
  // The browser first hands over what it already had. Pieces that arrive
  // before that belong after it.
  let early: string[] | undefined = [];
  let text = "";
  let end = -1;

  const append = (piece: string) => {
    const from = Math.max(0, text.length - (until?.length ?? 0));
    text += decoder.decode(Buffer.from(piece, "base64"), { stream: true });
    if (until && end < 0) end = text.indexOf(until, from);
  };

  return {
    start(buffered: string) {
      append(buffered);
      early?.forEach(append);
      early = undefined;
    },
    add(piece: string) {
      if (early) early.push(piece);
      else append(piece);
    },
    get started() {
      return early === undefined;
    },
    get reachedEnd() {
      return end >= 0;
    },
    /** Whether the response has come as far as `next`, behind its end. */
    hasFurther(next: string) {
      return text.includes(next, end);
    },
    /** Moves the end on to all that has arrived. */
    takeAll() {
      end = text.length;
    },
    /** The response up to `until`. */
    get text() {
      return end >= 0 ? text.slice(0, end) : text;
    },
    /** What has arrived of the whole response, from a position on. */
    from(position: number) {
      return text.slice(position);
    },
  };
}

/** A response that the page is receiving. */
type Download = {
  requestId: string;
  response: NetworkResponse;
  /** Missing where the browser only hands over complete responses. */
  stream?: ReturnType<typeof createPageStream>;
  /** Decoded bytes so far. */
  received: number;
};

async function loadAndCapture(
  browser: LaneBrowser,
  { targetId, sessionId }: LaneTab,
  target: URL,
  plan: NonNullable<EngineHttpRequest["browser"]>,
  signal: AbortSignal,
): Promise<LaneAnswer> {
  // Filled in by protocol events while the page loads.
  const page: {
    mainRequestId?: string;
    wanted?: Download;
    /** The request that the page announced in `plan.more`. */
    later?: Download;
    failure?: Error;
    wake?: () => void;
    /** Settles the command in flight once the page has failed. */
    interrupt?: (error: Error) => void;
    stopListening?: () => void;
  } = {};
  const site = target.hostname;
  const sizes = new Map<string, number>();
  const blocked = new Set(plan.blockHosts ?? []);
  const fail = (error: Error) => {
    page.failure ??= error;
    page.wake?.();
    page.interrupt?.(error);
  };
  // Waiting for an event must end when the browser dies or the caller
  // leaves, not only when the next event arrives.
  let limit = signal;
  const onAbort = () => fail(abortError(limit));
  const obey = (next: AbortSignal) => {
    limit.removeEventListener("abort", onAbort);
    limit = next;
    limit.addEventListener("abort", onAbort, { once: true });
  };
  obey(signal);
  const stopWatching = browser.onClose(() => fail(new Error("browser exited")));
  const check = () => {
    if (page.failure) throw page.failure;
    limit.throwIfAborted();
  };
  const cleanUp = async () => {
    limit.removeEventListener("abort", onAbort);
    stopWatching();
    page.stopListening?.();
    await closeTab(browser, targetId);
  };
  /** Waits until `ready` holds; false when that takes longer than `ms`. */
  const waitFor = async (ready: () => boolean, ms?: number) => {
    let expired = false;
    const timer =
      ms === undefined
        ? undefined
        : setTimeout(() => {
            expired = true;
            page.wake?.();
          }, ms);

    try {
      for (;;) {
        check();
        if (ready()) return true;
        if (expired) return false;
        await new Promise<void>((resolve) => {
          page.wake = resolve;
        });
      }
    } finally {
      clearTimeout(timer);
    }
  };

  const send = (method: string, params?: Record<string, unknown>) =>
    browser.send(method, params, sessionId);
  /** Reads a response while it arrives, as far as the browser offers that. */
  const follow = (
    requestId: string,
    response: NetworkResponse,
    until?: string,
  ): Download => {
    const stream = createPageStream(until);
    const download: Download = { requestId, response, stream, received: 0 };
    send("Network.streamResourceContent", { requestId })
      .then(({ bufferedData }) => {
        if (typeof bufferedData !== "string") throw new Error();
        stream.start(bufferedData);
      })
      .catch(() => {
        // Not offered: it is read once it is complete.
        download.stream = undefined;
      })
      .finally(() => page.wake?.());
    return download;
  };
  const isComplete = ({ requestId, stream }: Download) =>
    sizes.has(requestId) && (!stream || stream.started);
  const readBody = async (requestId: string) => {
    const { body, base64Encoded } = (await send("Network.getResponseBody", {
      requestId,
    })) as { body: string; base64Encoded: boolean };
    return base64Encoded ? Buffer.from(body, "base64").toString("utf8") : body;
  };
  const checkSize = ({ requestId }: Download, text = "") => {
    if (
      (sizes.get(requestId) ?? 0) > MAX_ENCODED_BYTES ||
      text.length > MAX_BODY_CHARS
    ) {
      throw new Error("browser response too large");
    }
  };

  /** Passes on what arrives of a download from `position` to its end. */
  const readOn = async (
    getDownload: () => Download | undefined,
    position: number,
    pass: (text: string) => void,
  ) => {
    let next = position;

    if (!(await waitFor(() => Boolean(getDownload()), LATER_REQUEST_MS))) {
      throw new Error("page did not ask for more");
    }

    const download = getDownload() as Download;

    if (download.response.status !== 200) {
      throw new Error(`HTTP ${download.response.status}`);
    }

    for (;;) {
      const complete = isComplete(download);
      const text = download.stream?.from(next) ?? "";

      if (text) {
        next += text.length;
        pass(text);
      } else if (complete) {
        if (!download.stream) {
          const body = await readBody(download.requestId);
          checkSize(download, body);
          pass(body.slice(next));
        }
        return;
      } else {
        await waitFor(
          () => isComplete(download) || Boolean(download.stream?.from(next)),
        );
      }
    }
  };

  /** Keeps the tab open for the rest, which nobody waits for any more. */
  const startTail = (
    getDownload: () => Download | undefined,
    position: number,
  ): LaneTail => {
    const stopper = new AbortController();
    obey(AbortSignal.any([stopper.signal, AbortSignal.timeout(TAIL_MS)]));
    let pass!: ReadableStreamDefaultController<string>;
    const text = new ReadableStream<string>({
      start(controller) {
        pass = controller;
      },
      cancel() {
        stopper.abort();
      },
    });
    const ended = readOn(getDownload, position, (piece) => pass.enqueue(piece))
      .then(() => pass.close())
      // Has no effect on a stream that has been cancelled.
      .catch((error) => pass.error(error));

    return {
      text,
      stop: () => stopper.abort(),
      ended,
      closed: ended.then(cleanUp),
    };
  };
  let tail: LaneTail | undefined;

  try {
    check();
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
          isLaneUrl(url, site) && !blocked.has(url?.hostname ?? "");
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

        // A check page is replaced by the next document of the same frame.
        const isMain =
          params?.type === "Document" &&
          (plan.document === undefined
            ? page.mainRequestId === undefined
            : params.frameId === targetId);

        if (isMain) {
          page.mainRequestId = requestId;

          if (!isLaneUrl(url, site) || url?.hostname !== site) {
            fail(new Error("browser left the search site"));
          } else if (plan.document !== undefined && response.status === 200) {
            // Read while it loads: the end of the page is not needed, and
            // getting it afterwards takes another 100 to 250 ms.
            page.wanted = follow(requestId, response, plan.until);
          } else if (plan.document !== undefined || response.status !== 200) {
            page.wanted = { requestId, response, received: 0 };
          }
        } else if (isLaneUrl(url, site) && url?.hostname === site) {
          if (!page.wanted && url.pathname === plan.capture) {
            page.wanted = { requestId, response, received: 0 };
          } else if (!page.later && url.pathname === plan.more?.later.path) {
            page.later = follow(requestId, response);
          }
        }
      } else if (method === "Network.dataReceived" && requestId) {
        // Counted while it arrives: a small compressed answer can unpack
        // into a very large one.
        const download = [page.wanted, page.later].find(
          (candidate) => candidate?.requestId === requestId,
        );

        if (download) {
          download.received += Number(params?.dataLength) || 0;

          if (typeof params?.data === "string") {
            download.stream?.add(params.data);
          }

          if (download.received > MAX_DECODED_BYTES) {
            fail(new Error("browser response too large"));
          }
        }
      } else if (method === "Network.loadingFinished" && requestId) {
        sizes.set(requestId, Number(params?.encodedDataLength) || 0);
      } else if (method === "Network.loadingFailed" && requestId) {
        if (
          requestId === page.mainRequestId ||
          requestId === page.wanted?.requestId ||
          requestId === page.later?.requestId ||
          page.mainRequestId === undefined
        ) {
          fail(
            page.mainRequestId === undefined
              ? new UnreachableError("browser could not load the page")
              : new Error("browser request failed"),
          );
        }
      } else if (method === "Inspector.targetCrashed") {
        fail(new Error("browser tab crashed"));
      }

      page.wake?.();
    });

    const navigation = (await ask("Page.navigate", {
      url: target.href,
    })) as { errorText?: string };

    if (navigation.errorText) {
      throw new UnreachableError("browser could not load the page");
    }

    const readWanted = async () => {
      await waitFor(() => {
        return Boolean(
          page.wanted &&
            (page.wanted.stream?.reachedEnd || isComplete(page.wanted)),
        );
      });
      const wanted = page.wanted as Download;
      const { stream } = wanted;
      const start = stream?.reachedEnd ? stream.text : "";
      const further = plan.further?.find(({ marker }) =>
        start.includes(marker),
      );

      if (stream && further) {
        await waitFor(
          () => stream.hasFurther(further.until) || isComplete(wanted),
          FURTHER_MS,
        );
        // What belongs to it can be in the next few pieces.
        await waitFor(() => isComplete(wanted), SETTLE_MS);
        stream.takeAll();
      }

      checkSize(wanted);
      let text = stream?.text;

      try {
        text ??= await readBody(wanted.requestId);
      } catch (error) {
        // The browser drops the body of a page that has already moved on.
        if (plan.document === undefined) throw error;
      }

      check();
      checkSize(wanted, text);
      return { download: wanted, text };
    };
    let captured = await readWanted();

    // Until the expected page is there, its place is taken by a check whose
    // script loads the next one. If none follows, the engine gets to see
    // the check itself.
    while (
      plan.document !== undefined &&
      captured.download.response.status === 200 &&
      !captured.text?.includes(plan.document) &&
      (await waitFor(() => page.wanted !== captured.download, CHECK_PAGE_MS))
    ) {
      captured = await readWanted();
    }

    if (captured.text === undefined) {
      throw new Error("browser could not read the page");
    }

    const { download, text } = captured;
    let response: EngineHttpResponse = {
      status: download.response.status,
      url: download.response.url,
      headers: toHeaders(download.response.headers),
      body: text,
    };

    // A later page or another filter: the page repeats its own request with
    // the changed parameters, as it does when a person scrolls or filters.
    if (
      plan.refetch &&
      download.requestId !== page.mainRequestId &&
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

    if (plan.more && response.status === 200) {
      if (text.includes(plan.more.rest)) {
        // Without a stream the body is the whole page already.
        if (download.stream?.reachedEnd) {
          tail = startTail(() => download, text.length);
        }
      } else if (text.includes(plan.more.later.marker)) {
        tail = startTail(() => page.later, 0);
      }
    }

    return { response, tail };
  } finally {
    // The caller's slot is released only after this: the tab must be gone.
    if (!tail) await cleanUp();
  }
}

/** Process-wide lane; the browser behind it starts on first use. */
function getBrowserLane() {
  const state = laneState();
  state.lane ??= new BrowserLane();
  return state.lane;
}

/** How far the browser is; it takes a few seconds to start. */
export function browserLaneState(): BrowserLaneState {
  return laneState().lane?.state ?? "stopped";
}

/** Starts the browser for a search that is likely to come. */
export function warmUpBrowserLane() {
  if (browserLaneAvailable()) getBrowserLane().warmUp();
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
