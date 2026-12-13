// Engine state shared by every tab of the process: engine-wide network bans
// (see health.ts) and, for engines that opt in, verification cookies from
// the engine's cookie jar. Both survive restarts through an optional
// EngineStateStore (Redis in the app; memory only in tests and the CLI).
//
// The store is best-effort. Each engine is loaded once per process before
// its first upstream request, waiting at most HYDRATE_WAIT_MS; a slow or
// failing store never fails a search and never throws into the request
// path. Writes are coalesced per key: at most one in flight and one pending
// (the latest) value, so a slow store neither piles up writes nor lets an
// older write land after a newer one. Cookie values are credentials:
// nothing here logs them.

import { Cookie } from "tough-cookie";

import {
  EngineBlocks,
  isNetworkBlock,
  MAX_BAN_LEVEL,
  type PersistedBlock,
} from "./health.ts";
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
/** The level outlives the ban itself, so the next ban still escalates. */
const BAN_MEMORY_MS = 24 * 60 * 60_000;
const LIFTED_TTL_MS = 60_000;
/** An emptied cookie set replaces the stored one briefly, then expires. */
const COOKIE_TOMBSTONE_TTL_MS = 60_000;
/** Stored bans further ahead than this are treated as corrupt. */
const MAX_STORED_BAN_AHEAD_MS = 24 * 60 * 60_000;
const MAX_COOKIE_TTL_MS = 31 * 24 * 60 * 60_000;
const SESSION_COOKIE_TTL_MS = 24 * 60 * 60_000;

const defaultCookieAccess: EngineCookieAccess = {
  export: exportEngineCookies,
  import: importEngineCookies,
};

const blockKey = (engine: EngineId) => `${engine}:block`;
const cookieKey = (engine: EngineId) => `${engine}:cookies`;

/** Resolves when `promise` settles or after `ms`, never rejects. */
function settle<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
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
    !isNetworkBlock(kind as BlockKind)
  ) {
    return undefined;
  }

  // Writers cap the level too; older entries may still be above the cap.
  return {
    bannedUntil,
    banLevel: Math.min(MAX_BAN_LEVEL, banLevel),
    kind: kind as BlockKind,
  };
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
  /** Per key: the write in flight and the latest value waiting behind it. */
  readonly #writes = new Map<
    string,
    { running: Promise<void>; next?: () => Promise<unknown> }
  >();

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

  /**
   * Persists changed opt-in cookies, after a run or after shared challenge
   * work. Never throws or blocks. A jar that lost a persisted cookie writes
   * an empty set, so a restart does not bring the old one back.
   */
  saveCookies(engine: EngineId) {
    const store = this.#store;
    const names = this.#persistedCookies[engine];
    if (!store || !names?.length) return;
    // The task reads the jar when it runs, so a coalesced write still
    // stores the latest cookies.
    this.#enqueue(cookieKey(engine), async () => {
      const cookies = await this.#cookies.export(engine, names);
      const saved = this.#savedCookies.get(engine);
      if (!cookies.length && saved === undefined) return;
      const print = fingerprint(cookies);
      if (print === saved) return;
      const ttl = cookies.length
        ? cookieTtl(cookies, this.#now())
        : COOKIE_TOMBSTONE_TTL_MS;
      if (ttl < 1_000) return;
      // The previous fingerprint stays until the store confirms the
      // replacement: after a failed write a later save retries, including
      // the empty set that removes a lost cookie from the store.
      await call(() =>
        store.set(cookieKey(engine), JSON.stringify({ cookies }), ttl),
      );
      this.#savedCookies.set(engine, print);
    });
  }

  /** Applies the stored ban and the stored cookies each as soon as it arrives. */
  async #hydrate(engine: EngineId, store: EngineStateStore) {
    const version = this.blocks.get(engine).version;
    const names = this.#persistedCookies[engine];
    const read = (key: string) => call(() => store.get(key)).catch(() => null);
    const block = read(blockKey(engine)).then((raw) => {
      const restored = parseBlock(raw, this.#now());

      // A ban or lift in this process is newer than anything stored.
      if (restored && this.blocks.get(engine).version === version) {
        this.blocks.restore(engine, restored);
      }
    });
    const cookies = names?.length
      ? read(cookieKey(engine)).then(async (raw) => {
          const stored = parseCookies(raw);
          if (!stored.length) return;
          await this.#cookies.import(engine, stored, names);
          this.#savedCookies.set(engine, fingerprint(stored));
        })
      : undefined;
    // Each part is awaited on its own: a failing cookie import must not end
    // the wait before a stored ban arrives.
    await Promise.allSettled([block, cookies]);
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
      call(() => store.set(blockKey(engine), value, Math.ceil(ttl))),
    );
  }

  /**
   * Runs a write for `key` now, or after the one in flight. A newer task
   * replaces a pending one; failures are swallowed. Writes to one key never
   * overlap, so the last task always lands last.
   */
  #enqueue(key: string, task: () => Promise<unknown>) {
    const slot = this.#writes.get(key);

    if (slot) {
      slot.next = task;
      return;
    }

    const run = (current: () => Promise<unknown>): Promise<void> =>
      call(current)
        .catch(() => undefined)
        .then(() => {
          const entry = this.#writes.get(key);
          const next = entry?.next;

          if (!entry || !next) {
            this.#writes.delete(key);
            return;
          }

          entry.next = undefined;
          entry.running = run(next);
        });

    this.#writes.set(key, { running: run(task) });
  }

  /** Resolves once queued writes are done; for tests and shutdown. */
  async flush() {
    while (this.#writes.size) {
      await Promise.all(
        [...this.#writes.values()].map(({ running }) => running),
      );
    }
  }
}
