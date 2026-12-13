// Per-engine health: latency and success EWMAs, a local token bucket, and a
// circuit breaker. A challenge page bans the engine with exponential
// backoff; after the ban one probe request is let through (half-open). A
// successful probe closes the circuit, a failed one doubles the ban.
//
// Every admission carries a ticket with the ban epoch it was admitted in.
// Requests that were already in flight when a ban started cannot lift,
// shorten or escalate that ban when they finish.
//
// Network-level blocks (`forbidden`, `rate-limited`) ban the network, not a
// tab, so they go to `EngineBlocks`, which every tab of the process shares:
// one tab's 403 suspends the engine everywhere, and after the ban exactly
// one probe is admitted across all tabs. Challenges, timeouts, errors and
// parse failures stay per tab. `EngineBlocks` can be limited to the engines
// known to ban the whole network (Mojeek); for the others a 403 can concern
// one endpoint only (DuckDuckGo answers 403 for a stale video token), so it
// stays a per-tab ban.

import type { BlockKind, EngineId } from "./types.ts";

const LATENCY_ALPHA = 0.2;
const SUCCESS_ALPHA = 0.1;

const BLOCK_BASE_BAN_MS: Record<BlockKind, number> = {
  captcha: 10 * 60_000,
  "rate-limited": 2 * 60_000,
  forbidden: 10 * 60_000,
  unexpected: 60_000,
};
const ERROR_BASE_BAN_MS = 30_000;
const ERRORS_BEFORE_BAN = 3;
const MAX_BAN_MS = 6 * 60 * 60_000;

/** Bucket: a short burst is fine, sustained traffic is paced. */
const BUCKET_CAPACITY = 6;
const BUCKET_REFILL_PER_MS = 1 / 2_000;
/** A shared probe that never reports back frees its slot after this long. */
const SHARED_PROBE_LEASE_MS = 60_000;

/** Block kinds that ban the whole network, so every tab of an engine. */
export function isNetworkBlock(kind: BlockKind | undefined) {
  return kind === "forbidden" || kind === "rate-limited";
}

function banUntil(now: number, baseMs: number, level: number) {
  const banMs = Math.min(MAX_BAN_MS, baseMs * 2 ** level);
  // Up to 10% jitter so a restarted process does not probe in lockstep.
  const jitter = Math.floor(Math.random() * banMs * 0.1);
  return now + Math.min(MAX_BAN_MS, banMs + jitter);
}

export type FailureKind = "blocked" | "timeout" | "error" | "parse";

export type EngineHealthSnapshot = {
  engine: EngineId;
  state: "ok" | "banned" | "probing";
  latencyEwmaMs?: number;
  successRate: number;
  consecutiveFailures: number;
  bannedUntil?: string;
  banLevel: number;
  lastError?: string;
};

type HealthState = {
  latencyEwmaMs?: number;
  successRate: number;
  consecutiveFailures: number;
  bannedUntil: number;
  banLevel: number;
  probeInFlight: boolean;
  /** Incremented whenever a ban starts. */
  epoch: number;
  tokens: number;
  tokensUpdatedAt: number;
  lastError?: string;
};

export type AdmissionTicket = {
  epoch: number;
  probe: boolean;
  /** Engine-wide epoch, see `EngineBlocks`. */
  sharedEpoch?: number;
  sharedProbe?: boolean;
};

export type EngineBlockState = {
  bannedUntil: number;
  banLevel: number;
  kind: BlockKind;
  probeInFlight: boolean;
  probeStartedAt: number;
  /** Incremented whenever a ban starts or is restored. */
  epoch: number;
  /** Incremented on every change, including a lifted ban. */
  version: number;
};

/** The persistable part of an engine-wide ban. */
export type PersistedBlock = {
  bannedUntil: number;
  banLevel: number;
  kind: BlockKind;
};

/**
 * Engine-wide network bans, shared by the `EngineHealth` of every tab.
 * `onChange` sees each new, escalated or lifted ban (not restored ones).
 */
export class EngineBlocks {
  readonly #states = new Map<EngineId, EngineBlockState>();
  readonly #onChange?: (engine: EngineId, block: PersistedBlock) => void;

  readonly #engines?: ReadonlySet<EngineId>;

  constructor(
    options: {
      onChange?: (engine: EngineId, block: PersistedBlock) => void;
      /** Engines whose network blocks are engine-wide; all when omitted. */
      engines?: Iterable<EngineId>;
    } = {},
  ) {
    this.#onChange = options.onChange;
    this.#engines = options.engines ? new Set(options.engines) : undefined;
  }

  /** Whether this engine's network blocks suspend it on every tab. */
  covers(engine: EngineId) {
    return this.#engines?.has(engine) ?? true;
  }

  get(engine: EngineId): EngineBlockState {
    let state = this.#states.get(engine);

    if (!state) {
      state = {
        bannedUntil: 0,
        banLevel: 0,
        kind: "forbidden",
        probeInFlight: false,
        probeStartedAt: 0,
        epoch: 0,
        version: 0,
      };
      this.#states.set(engine, state);
    }

    return state;
  }

  /** Starts a ban, or doubles it after a failed probe. */
  ban(engine: EngineId, now: number, kind: BlockKind) {
    const state = this.get(engine);
    const until = banUntil(now, BLOCK_BASE_BAN_MS[kind], state.banLevel);
    state.bannedUntil = Math.max(state.bannedUntil, until);
    state.banLevel += 1;
    state.kind = kind;
    state.probeInFlight = false;
    state.epoch += 1;
    state.version += 1;
    this.#notify(engine, state);
  }

  lift(engine: EngineId) {
    const state = this.get(engine);
    state.bannedUntil = 0;
    state.banLevel = 0;
    state.probeInFlight = false;
    state.version += 1;
    this.#notify(engine, state);
  }

  /** Applies a ban loaded from a store. In-flight requests cannot lift it. */
  restore(engine: EngineId, block: PersistedBlock) {
    const state = this.get(engine);
    state.bannedUntil = Math.max(state.bannedUntil, block.bannedUntil);
    state.banLevel = Math.max(state.banLevel, block.banLevel);
    state.kind = block.kind;
    state.probeInFlight = false;
    state.epoch += 1;
    state.version += 1;
  }

  #notify(engine: EngineId, state: EngineBlockState) {
    try {
      this.#onChange?.(engine, {
        bannedUntil: state.bannedUntil,
        banLevel: state.banLevel,
        kind: state.kind,
      });
    } catch {
      // Persistence must never fail a request.
    }
  }
}

export type Admission =
  | { allowed: true; probe: boolean; ticket: AdmissionTicket }
  | {
      allowed: false;
      reason: "banned" | "probing" | "rate-limited";
      retryAt?: number;
    };

export class EngineHealth {
  readonly #states = new Map<EngineId, HealthState>();
  readonly #now: () => number;
  /** Engine-wide bans; pass the same instance to every tab. */
  readonly blocks: EngineBlocks;

  constructor(now: () => number = Date.now, blocks = new EngineBlocks()) {
    this.#now = now;
    this.blocks = blocks;
  }

  #sharedProbeBusy(shared: EngineBlockState, now: number) {
    return (
      shared.probeInFlight &&
      now - shared.probeStartedAt < SHARED_PROBE_LEASE_MS
    );
  }

  #get(engine: EngineId): HealthState {
    let state = this.#states.get(engine);

    if (!state) {
      state = {
        successRate: 1,
        consecutiveFailures: 0,
        bannedUntil: 0,
        banLevel: 0,
        probeInFlight: false,
        epoch: 0,
        tokens: BUCKET_CAPACITY,
        tokensUpdatedAt: this.#now(),
      };
      this.#states.set(engine, state);
    }

    return state;
  }

  /** Whole tokens left for a new run, without consuming a probe or a token. */
  available(engine: EngineId) {
    const state = this.#get(engine);
    const shared = this.blocks.get(engine);
    const now = this.#now();
    if (
      state.bannedUntil > now ||
      state.probeInFlight ||
      shared.bannedUntil > now ||
      this.#sharedProbeBusy(shared, now)
    )
      return 0;
    return Math.floor(
      Math.min(
        BUCKET_CAPACITY,
        state.tokens +
          Math.max(0, now - state.tokensUpdatedAt) * BUCKET_REFILL_PER_MS,
      ),
    );
  }

  /**
   * Decides whether an engine run may start now and, if so, takes a token.
   * The bucket counts engine runs (one per query and page), not HTTP
   * requests: a run may add follow-ups such as Brave's link resolution or a
   * challenge solve. Interactive searches skip an engine rather than wait.
   */
  admit(engine: EngineId): Admission {
    const state = this.#get(engine);
    const shared = this.blocks.get(engine);
    const now = this.#now();

    if (state.bannedUntil > now) {
      return { allowed: false, reason: "banned", retryAt: state.bannedUntil };
    }

    if (shared.bannedUntil > now) {
      return { allowed: false, reason: "banned", retryAt: shared.bannedUntil };
    }

    const probe = state.banLevel > 0;
    const sharedProbe = shared.banLevel > 0;

    if (
      (probe && state.probeInFlight) ||
      (sharedProbe && this.#sharedProbeBusy(shared, now))
    ) {
      return { allowed: false, reason: "probing" };
    }

    state.tokens = Math.min(
      BUCKET_CAPACITY,
      state.tokens + (now - state.tokensUpdatedAt) * BUCKET_REFILL_PER_MS,
    );
    state.tokensUpdatedAt = now;

    if (state.tokens < 1) {
      return {
        allowed: false,
        reason: "rate-limited",
        retryAt: now + Math.ceil((1 - state.tokens) / BUCKET_REFILL_PER_MS),
      };
    }

    state.tokens -= 1;

    if (probe) {
      state.probeInFlight = true;
    }

    if (sharedProbe) {
      shared.probeInFlight = true;
      shared.probeStartedAt = now;
    }

    return {
      allowed: true,
      probe: probe || sharedProbe,
      ticket: {
        epoch: state.epoch,
        probe,
        sharedEpoch: shared.epoch,
        sharedProbe,
      },
    };
  }

  /** Returns true when this success lifted an engine-wide ban. */
  recordSuccess(
    engine: EngineId,
    latencyMs: number,
    ticket: AdmissionTicket,
  ): boolean {
    const state = this.#get(engine);
    const shared = this.blocks.get(engine);
    state.latencyEwmaMs =
      state.latencyEwmaMs === undefined
        ? latencyMs
        : state.latencyEwmaMs +
          LATENCY_ALPHA * (latencyMs - state.latencyEwmaMs);
    state.successRate += SUCCESS_ALPHA * (1 - state.successRate);
    // While an engine-wide ban is armed only its probe carries the current
    // epoch; anything admitted before the ban must not lift it.
    const lifted = ticket.sharedEpoch === shared.epoch && shared.banLevel > 0;

    if (lifted) {
      this.blocks.lift(engine);
    }

    if (ticket.epoch !== state.epoch) {
      // Admitted before the current ban: it must not lift it.
      return lifted;
    }

    state.consecutiveFailures = 0;
    state.banLevel = 0;
    state.bannedUntil = 0;
    state.probeInFlight = false;
    state.lastError = undefined;
    return lifted;
  }

  /** Returns true when this failure started a new ban. */
  recordFailure(
    engine: EngineId,
    ticket: AdmissionTicket,
    kind: FailureKind,
    message: string,
    blockKind?: BlockKind,
  ): boolean {
    const state = this.#get(engine);
    const shared = this.blocks.get(engine);
    const now = this.#now();
    const network =
      kind === "blocked" &&
      isNetworkBlock(blockKind) &&
      this.blocks.covers(engine);
    state.successRate += SUCCESS_ALPHA * (0 - state.successRate);
    let sharedBan = false;

    // A network-level block bans the engine on every tab; a failed shared
    // probe (of any kind) doubles that ban.
    if (
      ticket.sharedEpoch === shared.epoch &&
      (network || ticket.sharedProbe)
    ) {
      this.blocks.ban(
        engine,
        now,
        network && blockKind ? blockKind : shared.kind,
      );
      sharedBan = true;
    }

    if (ticket.epoch !== state.epoch) {
      // A ban that started after this request was admitted already covers it.
      return sharedBan;
    }

    state.lastError = message;
    state.probeInFlight = false;
    state.consecutiveFailures += 1;

    if (network) {
      return sharedBan;
    }

    let baseMs: number | undefined;

    if (kind === "blocked") {
      baseMs = BLOCK_BASE_BAN_MS[blockKind ?? "unexpected"];
    } else if (ticket.probe || state.consecutiveFailures >= ERRORS_BEFORE_BAN) {
      baseMs = ERROR_BASE_BAN_MS;
    }

    if (baseMs === undefined) {
      return sharedBan;
    }

    const until = banUntil(now, baseMs, state.banLevel);
    state.bannedUntil = Math.max(state.bannedUntil, until);
    state.banLevel += 1;
    state.epoch += 1;
    return true;
  }

  /** Higher is better: success rate divided by typical latency. */
  rank(engine: EngineId) {
    const state = this.#get(engine);
    return state.successRate / Math.max(50, state.latencyEwmaMs ?? 500);
  }

  /** This tab's view: its own bans and the engine-wide one, whichever is longer. */
  snapshot(engine: EngineId): EngineHealthSnapshot {
    const state = this.#get(engine);
    const shared = this.blocks.get(engine);
    const now = this.#now();
    const bannedUntil = Math.max(state.bannedUntil, shared.bannedUntil);
    const banned = bannedUntil > now;
    const banLevel = Math.max(state.banLevel, shared.banLevel);

    return {
      engine,
      state: banned ? "banned" : banLevel > 0 ? "probing" : "ok",
      latencyEwmaMs:
        state.latencyEwmaMs === undefined
          ? undefined
          : Math.round(state.latencyEwmaMs),
      successRate: Math.round(state.successRate * 1000) / 1000,
      consecutiveFailures: state.consecutiveFailures,
      bannedUntil: banned ? new Date(bannedUntil).toISOString() : undefined,
      banLevel,
      lastError: state.lastError,
    };
  }
}
