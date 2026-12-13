// Real-browser lane for the few endpoints that only answer a genuine
// browser. DuckDuckGo's image feed checks a value its own page script
// computes in the rendering engine; an HTTP client cannot produce it and a
// headless browser is turned away. The lane loads the search page in an
// unmodified Chromium (on a virtual display where the host has no screen)
// and hands back the response the page itself received. Nothing is patched,
// spoofed or injected: the page runs exactly as it does for a person.
//
// The lane is opt-in through ENGINE_BROWSER_PATH (the container image sets
// it). The browser starts on first use, serves a few tabs at a time, and
// exits after a quiet period so an idle app holds no browser in memory.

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

import { type EngineFetchOptions, engineFetch } from "./http.ts";
import type {
  EngineHttpRequest,
  EngineHttpResponse,
  EngineId,
} from "./types.ts";

/** Hosts the lane may open. It never browses anywhere else. */
const ALLOWED_HOSTS = new Set(["duckduckgo.com"]);
const DEFAULT_TIMEOUT_MS = 5_000;
const LAUNCH_TIMEOUT_MS = 15_000;
const DEFAULT_IDLE_MS = 60_000;
const CLOSE_GRACE_MS = 3_000;
const PROFILE_PREFIX = "adminsearch-browser-";
const STALE_PROFILE_MS = 60 * 60_000;
const MAX_TABS = 2;
const MAX_BODY_CHARS = 4 * 1024 * 1024;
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

type Browser = {
  send(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
  ): Promise<Record<string, unknown>>;
  listen(sessionId: string, listener: CdpListener): () => void;
  close(): void;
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
    idleMs: Number.isFinite(idleMs) && idleMs > 0 ? idleMs : DEFAULT_IDLE_MS,
    extraArgs: env.ENGINE_BROWSER_ARGS?.split(/\s+/u).filter(Boolean) ?? [],
  };
}

let availability: boolean | undefined;

/** True when a browser is configured and its executable exists. */
export function browserLaneAvailable() {
  if (availability === undefined) {
    const config = browserLaneConfig();
    availability = Boolean(config && existsSync(config.executable));
  }

  return availability;
}

/** Only for tests: forget the cached availability check. */
export function resetBrowserLaneAvailability(value?: boolean) {
  availability = value;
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

/** Starts Xvfb on a free display and resolves to its number. */
async function startDisplay(xvfb: string) {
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
    { stdio: ["ignore", "ignore", "ignore", "pipe"] },
  );
  const display = await new Promise<string>((resolve, reject) => {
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
      text += chunk.toString("utf8");

      if (text.includes("\n")) {
        clearTimeout(timer);
        resolve(`:${text.trim()}`);
      }
    });
  }).catch((error: unknown) => {
    child.kill("SIGKILL");
    throw error;
  });

  return { child, display };
}

/**
 * Starts the browser and speaks the DevTools protocol over a private pipe
 * (no listening debug port).
 */
async function launchBrowser(config: BrowserLaneConfig): Promise<Browser> {
  const needsDisplay =
    process.platform === "linux" && !process.env.DISPLAY && config.xvfb;
  const display = needsDisplay
    ? await startDisplay(config.xvfb as string)
    : undefined;
  sweepStaleProfiles();
  const profile = mkdtempSync(join(tmpdir(), PROFILE_PREFIX));
  const args = [
    `--user-data-dir=${profile}`,
    "--remote-debugging-pipe",
    `--window-size=${WINDOW.width},${WINDOW.height}`,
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
    env: {
      ...process.env,
      ...(display ? { DISPLAY: display.display } : {}),
      // Everything the browser writes stays in its throwaway profile, so a
      // read-only container with a writable temp directory is enough.
      HOME: profile,
      XDG_CONFIG_HOME: join(profile, ".config"),
      XDG_CACHE_HOME: join(profile, ".cache"),
    },
  });
  const toBrowser = child.stdio[3] as Writable;
  const fromBrowser = child.stdio[4];
  const pending = new Map<
    number,
    {
      resolve: (value: Record<string, unknown>) => void;
      reject: (error: Error) => void;
    }
  >();
  const listeners = new Map<string, Set<CdpListener>>();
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
    display?.child.kill("SIGKILL");
    removeProfile(profile);
    // Child processes of a killed browser can still write for a moment.
    setTimeout(() => removeProfile(profile), 2_000).unref();
  };
  const kill = () => {
    child.kill("SIGKILL");
    cleanup();
  };

  // A parent that exits must not leave a browser behind.
  process.once("exit", kill);
  const closed = waitForExit(child).then(() => {
    process.removeListener("exit", kill);
    cleanup();
  });

  toBrowser.on("error", () => undefined);
  fromBrowser?.on("error", () => undefined);
  fromBrowser?.on("data", (chunk: Buffer) => {
    buffered += chunk.toString("utf8");

    for (;;) {
      const end = buffered.indexOf("\0");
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
      }
    }
  });

  const browser: Browser = {
    send(method, params = {}, sessionId) {
      if (dead) {
        return Promise.reject(new Error("browser exited"));
      }

      return new Promise((resolve, reject) => {
        nextId += 1;
        pending.set(nextId, { resolve, reject });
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
  launch?: (config: BrowserLaneConfig) => Promise<Browser>;
};

export class BrowserLane {
  readonly #config: BrowserLaneConfig;
  readonly #launch: (config: BrowserLaneConfig) => Promise<Browser>;
  #browser?: Promise<Browser>;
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
  }

  /** Starts the browser unless it is already running or starting. */
  #ensure() {
    if (!this.#browser) {
      const launching = this.#launch(this.#config);
      this.#browser = launching;
      launching.then(
        (browser) => {
          // A crashed browser is replaced on the next request.
          void browser.closed.then(() => {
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
   * received for `request.browser.capture`. A main document that is not a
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

    if (target.protocol !== "https:" || !ALLOWED_HOSTS.has(target.hostname)) {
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
    const launching = this.#ensure();
    launching.catch(() => undefined);
    await this.#acquire(signal);

    try {
      const browser = await raceAbort(launching, signal);
      return await raceAbort(
        loadAndCapture(browser, target, plan, signal),
        signal,
      );
    } finally {
      this.#release();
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

async function loadAndCapture(
  browser: Browser,
  target: URL,
  plan: NonNullable<EngineHttpRequest["browser"]>,
  signal: AbortSignal,
): Promise<EngineHttpResponse> {
  const { targetId } = (await browser.send("Target.createTarget", {
    url: "about:blank",
  })) as { targetId: string };
  // Filled in by protocol events while the page loads.
  const page: {
    mainRequestId?: string;
    wanted?: { requestId: string; response: NetworkResponse };
    failure?: Error;
    wake?: () => void;
    stopListening?: () => void;
  } = {};
  const settled = new Set<string>();

  // The tab is closed however this ends, also when the caller gave up.
  const closeTab = () => {
    page.stopListening?.();
    browser.send("Target.closeTarget", { targetId }).catch(() => undefined);
    page.wake?.();
  };
  signal.addEventListener("abort", closeTab, { once: true });

  try {
    const { sessionId } = (await browser.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    })) as { sessionId: string };
    const send = (method: string, params?: Record<string, unknown>) =>
      browser.send(method, params, sessionId);

    page.stopListening = browser.listen(sessionId, ({ method, params }) => {
      const requestId = params?.requestId as string | undefined;

      if (method === "Network.responseReceived" && requestId) {
        const response = params?.response as NetworkResponse;
        const url = URL.parse(response.url);

        if (params?.type === "Document" && page.mainRequestId === undefined) {
          page.mainRequestId = requestId;

          if (response.status !== 200) {
            page.wanted = { requestId, response };
          }
        } else if (
          !page.wanted &&
          url &&
          ALLOWED_HOSTS.has(url.hostname) &&
          url.pathname === plan.capture
        ) {
          page.wanted = { requestId, response };
        }
      } else if (method === "Network.loadingFinished" && requestId) {
        settled.add(requestId);
      } else if (method === "Network.loadingFailed" && requestId) {
        if (
          requestId === page.mainRequestId ||
          requestId === page.wanted?.requestId
        ) {
          page.failure = new Error("browser request failed");
        }
      } else if (method === "Inspector.targetCrashed") {
        page.failure = new Error("browser tab crashed");
      }

      page.wake?.();
    });

    await send("Network.enable");

    if (plan.block?.length) {
      await send("Network.setBlockedURLs", { urls: plan.block });
    }

    await send("Page.navigate", { url: target.href });

    while (!(page.wanted && settled.has(page.wanted.requestId))) {
      signal.throwIfAborted();
      if (page.failure) throw page.failure;
      await new Promise<void>((resolve) => {
        page.wake = resolve;
      });
    }

    const captured = page.wanted;
    const { body, base64Encoded } = (await send("Network.getResponseBody", {
      requestId: captured.requestId,
    })) as { body: string; base64Encoded: boolean };
    let response: EngineHttpResponse = {
      status: captured.response.status,
      url: captured.response.url,
      headers: toHeaders(captured.response.headers),
      body: (base64Encoded
        ? Buffer.from(body, "base64").toString("utf8")
        : body
      ).slice(0, MAX_BODY_CHARS),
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

      const { result } = (await send("Runtime.evaluate", {
        expression: `fetch(${JSON.stringify(url.href)}, { credentials: "include" }).then(async (r) => JSON.stringify({ status: r.status, body: (await r.text()).slice(0, ${MAX_BODY_CHARS}) }))`,
        awaitPromise: true,
        returnByValue: true,
      })) as { result?: { value?: unknown } };
      const again = JSON.parse(String(result?.value)) as {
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

    return response;
  } finally {
    signal.removeEventListener("abort", closeTab);
    closeTab();
  }
}

let sharedLane: BrowserLane | undefined;

/** Process-wide lane; the browser behind it starts on first use. */
export function getBrowserLane() {
  sharedLane ??= new BrowserLane();
  return sharedLane;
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
