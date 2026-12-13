// Engine state shared by every tab of the process: engine-wide network bans
// (see health.ts) and, for engines that opt in, verification cookies from
// the engine's cookie jar. Both survive restarts through an optional
// EngineStateStore (Redis in the app; memory only in tests and the CLI).
//
// The store is best-effort. Each engine is loaded once per process before
// its first upstream request, waiting at most HYDRATE_WAIT_MS; a slow or
// failing store never fails a search and never throws into the request
// path. Cookie values are credentials: nothing here logs them.

import { Cookie } from "tough-cookie";

import { EngineBlocks, isNetworkBlock, type PersistedBlock } from "./health.ts";
import {
  exportEngineCookies,
  importEngineCookies,
  type StoredCookie,
} from "./http.ts";
import type { BlockKind, EngineId } from "./types.ts";

export type EngineStateStore = {
  get(key: string): Promise<string | null>;
  /** `ttlMs` is a positive whole number of milliseconds. */
  set(key: string, value: string, ttlMs: number): Promise<void>;
};

/** Reads and fills an engine's cookie jar; injectable for tests. */
export type EngineCookieAccess = {
  export(engine: EngineId, names: readonly string[]): Promise<StoredCookie[]>;
  import(
    engine: EngineId,
    cookies: readonly unknown[],
    names: readonly string[],
  ): Promise<number>;
};

export type EngineSharedStateOptions = {
  store?: EngineStateStore;
  /** Engines whose network blocks are engine-wide; all when omitted. */
  networkBanEngines?: Iterable<EngineId>;
  /** Cookie names to persist per engine, for example Mojeek's `chllg`. */
  persistedCookies?: Partial<Record<EngineId, readonly string[]>>;
  cookies?: EngineCookieAccess;
  now?: () => number;
  hydrateWaitMs?: number;
};

const HYDRATE_WAIT_MS = 300;
/** Upper bound for a store write; later writes queue behind it. */
const WRITE_TIMEOUT_MS = 5_000;
/** The level outlives the ban itself, so the next ban still escalates. */
const BAN_MEMORY_MS = 24 * 60 * 60_000;
const LIFTED_TTL_MS = 60_000;
/** Stored bans further ahead than this are treated as corrupt. */
const MAX_STORED_BAN_AHEAD_MS = 24 * 60 * 60_000;
const MAX_STORED_BAN_LEVEL = 32;
const MAX_COOKIE_TTL_MS = 31 * 24 * 60 * 60_000;
const SESSION_COOKIE_TTL_MS = 24 * 60 * 60_000;

const defaultCookieAccess: EngineCookieAccess = {
  export: exportEngineCookies,
  import: importEngineCookies,
};

const blockKey = (engine: EngineId) => `${engine}:block`;
const cookieKey = (engine: EngineId) => `${engine}:cookies`;

/**
 * Resolves when `promise` settles or after `ms`, never rejects. A background
 * deadline (`unref`) does not keep the process alive.
 */
function settle<T>(
  promise: Promise<T>,
  ms: number,
  unref = false,
): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    if (unref) timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      },
    );
  });
}

/** Calls the store without letting a synchronous throw escape. */
function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return Promise.resolve(fn());
  } catch (error) {
    return Promise.reject(error);
  }
}

function parseBlock(raw: string | null | undefined, now: number) {
  if (!raw) return undefined;
  let value: unknown;

  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }

  const { bannedUntil, banLevel, kind } = (value ?? {}) as Record<
    string,
    unknown
  >;

  if (
    typeof bannedUntil !== "number" ||
    !Number.isFinite(bannedUntil) ||
    bannedUntil > now + MAX_STORED_BAN_AHEAD_MS ||
    typeof banLevel !== "number" ||
    !Number.isSafeInteger(banLevel) ||
    banLevel < 1 ||
    banLevel > MAX_STORED_BAN_LEVEL ||
    !isNetworkBlock(kind as BlockKind)
  ) {
    return undefined;
  }

  return { bannedUntil, banLevel, kind: kind as BlockKind };
}

function parseCookies(raw: string | null | undefined): unknown[] {
  if (!raw) return [];

  try {
    const value = JSON.parse(raw) as { cookies?: unknown };
    return Array.isArray(value?.cookies) ? value.cookies : [];
  } catch {
    return [];
  }
}

/** Identifies a cookie set without fields that change on every request. */
function fingerprint(cookies: readonly unknown[]) {
  return JSON.stringify(
    cookies.map((value) => {
      const cookie = (value ?? {}) as Record<string, unknown>;
      return [
        cookie.key,
        cookie.value,
        cookie.domain,
        cookie.path,
        cookie.expires,
        cookie.maxAge,
      ];
    }),
  );
}

/** Time until the first cookie expires, capped; 0 when one already has. */
function cookieTtl(cookies: readonly StoredCookie[], now: number) {
  let ttl = MAX_COOKIE_TTL_MS;

  for (const value of cookies) {
    const expiry = Cookie.fromJSON(value)?.expiryTime();
    ttl = Math.min(
      ttl,
      expiry === undefined ? SESSION_COOKIE_TTL_MS : Math.floor(expiry - now),
    );
  }

  return Math.max(0, ttl);
}

export class EngineSharedState {
  readonly blocks: EngineBlocks;
  #store?: EngineStateStore;
  readonly #cookies: EngineCookieAccess;
  readonly #persistedCookies: Partial<Record<EngineId, readonly string[]>>;
  readonly #now: () => number;
  readonly #waitMs: number;
  readonly #hydrations = new Map<EngineId, Promise<void>>();
  /** Engines nobody needs to wait for any more. */
  readonly #settled = new Set<EngineId>();
  readonly #savedCookies = new Map<EngineId, string>();
  readonly #writes = new Map<string, Promise<unknown>>();

  constructor(options: EngineSharedStateOptions = {}) {
    this.blocks = new EngineBlocks({
      onChange: (engine, block) => this.#saveBlock(engine, block),
      engines: options.networkBanEngines,
    });
    this.#store = options.store;
    this.#cookies = options.cookies ?? defaultCookieAccess;
    this.#persistedCookies = options.persistedCookies ?? {};
    this.#now = options.now ?? Date.now;
    this.#waitMs = options.hydrateWaitMs ?? HYDRATE_WAIT_MS;
  }

  /** Installs or removes the store. Engines not yet loaded load from it. */
  setStore(store: EngineStateStore | undefined) {
    this.#store = store;
  }

  /**
   * Loads an engine's stored state once per process. Returns a promise to
   * await before the engine's first upstream request (at most the hydrate
   * wait), or undefined when there is nothing to wait for. A load that
   * finishes late still applies, unless this process changed the same state
   * in the meantime.
   */
  ready(engine: EngineId): Promise<void> | undefined {
    const store = this.#store;
    if (!store || this.#settled.has(engine)) return undefined;
    let hydration = this.#hydrations.get(engine);

    if (!hydration) {
      hydration = this.#hydrate(engine, store)
        .catch(() => undefined)
        .finally(() => this.#settled.add(engine));
      this.#hydrations.set(engine, hydration);
    }

    return settle(hydration, this.#waitMs).then(() => {
      // Only the first searches wait; later ones go ahead regardless.
      this.#settled.add(engine);
    });
  }

  /** Persists changed opt-in cookies after a run. Never throws or blocks. */
  saveCookies(engine: EngineId) {
    const store = this.#store;
    const names = this.#persistedCookies[engine];
    if (!store || !names?.length) return;
    this.#enqueue(cookieKey(engine), async () => {
      const cookies = await this.#cookies.export(engine, names);
      if (!cookies.length) return;
      const print = fingerprint(cookies);
      if (print === this.#savedCookies.get(engine)) return;
      const ttl = cookieTtl(cookies, this.#now());
      if (ttl < 1_000) return;
      this.#savedCookies.set(engine, print);
      const written = await settle(
        call(() =>
          store
            .set(cookieKey(engine), JSON.stringify({ cookies }), ttl)
            .then(() => true),
        ),
        WRITE_TIMEOUT_MS,
        true,
      );
      if (!written) this.#savedCookies.delete(engine);
    });
  }

  async #hydrate(engine: EngineId, store: EngineStateStore) {
    const version = this.blocks.get(engine).version;
    const names = this.#persistedCookies[engine];
    const read = (key: string) => call(() => store.get(key)).catch(() => null);
    const [block, cookies] = await Promise.all([
      read(blockKey(engine)),
      names?.length ? read(cookieKey(engine)) : null,
    ]);
    const restored = parseBlock(block, this.#now());

    // A ban or lift in this process is newer than anything stored.
    if (restored && this.blocks.get(engine).version === version) {
      this.blocks.restore(engine, restored);
    }

    const stored = parseCookies(cookies);

    if (names?.length && stored.length) {
      await this.#cookies.import(engine, stored, names);
      this.#savedCookies.set(engine, fingerprint(stored));
    }
  }

  #saveBlock(engine: EngineId, block: PersistedBlock) {
    const store = this.#store;
    if (!store) return;
    const ttl =
      block.banLevel > 0
        ? Math.max(0, block.bannedUntil - this.#now()) + BAN_MEMORY_MS
        : LIFTED_TTL_MS;
    const value = JSON.stringify(block);
    this.#enqueue(blockKey(engine), () =>
      settle(
        call(() => store.set(blockKey(engine), value, Math.ceil(ttl))),
        WRITE_TIMEOUT_MS,
        true,
      ),
    );
  }

  /** Writes to one key run in order; failures are swallowed. */
  #enqueue(key: string, task: () => Promise<unknown>) {
    const previous = this.#writes.get(key) ?? Promise.resolve();
    const next = previous.then(task).catch(() => undefined);
    this.#writes.set(key, next);
    void next.finally(() => {
      if (this.#writes.get(key) === next) this.#writes.delete(key);
    });
  }

  /** Resolves once queued writes are done; for tests and shutdown. */
  async flush() {
    while (this.#writes.size) {
      await Promise.all(this.#writes.values());
    }
  }
}
