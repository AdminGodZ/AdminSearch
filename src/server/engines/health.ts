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
/** Higher levels change nothing: the ban is capped at MAX_BAN_MS anyway. */
export const MAX_BAN_LEVEL = 32;

/** Bucket: a short burst is fine, sustained traffic is paced. */
const BUCKET_CAPACITY = 6;
const BUCKET_REFILL_PER_MS = 1 / 2_000;
/** A probe that never reports back frees its slot after this long. */
const PROBE_LEASE_MS = 60_000;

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

type EngineHealthSnapshot = {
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
  /** Base of the current ban; an escalation never shortens it. */
  banBaseMs: number;
  probeInFlight: boolean;
  probeStartedAt: number;
  /** Generation of the latest probe grant; only that probe may report. */
  probeId: number;
  /** Incremented whenever a ban starts. */
  epoch: number;
  tokens: number;
  tokensUpdatedAt: number;
  lastError?: string;
};

export type AdmissionTicket = {
  epoch: number;
  probe: boolean;
  probeId?: number;
  /** Engine-wide epoch, see `EngineBlocks`. */
  sharedEpoch?: number;
  sharedProbe?: boolean;
  sharedProbeId?: number;
};

export type EngineBlockState = {
  bannedUntil: number;
  banLevel: number;
  kind: BlockKind;
  probeInFlight: boolean;
  probeStartedAt: number;
  /** Generation of the latest probe grant; only that probe may report. */
  probeId: number;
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
        probeId: 0,
        epoch: 0,
        version: 0,
      };
      this.#states.set(engine, state);
    }

    return state;
  }

  /**
   * Starts a ban, or doubles it after a failed probe. An escalation keeps
   * the longer base of the previous and the new kind.
   */
  ban(engine: EngineId, now: number, kind: BlockKind) {
    const state = this.get(engine);
    const base =
      state.banLevel > 0 &&
      BLOCK_BASE_BAN_MS[state.kind] > BLOCK_BASE_BAN_MS[kind]
        ? state.kind
        : kind;
    const until = banUntil(now, BLOCK_BASE_BAN_MS[base], state.banLevel);
    state.bannedUntil = Math.max(state.bannedUntil, until);
    state.banLevel = Math.min(MAX_BAN_LEVEL, state.banLevel + 1);
    state.kind = base;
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
    state.banLevel = Math.min(
      MAX_BAN_LEVEL,
      Math.max(state.banLevel, block.banLevel),
    );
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

  #probeBusy(
    slot: { probeInFlight: boolean; probeStartedAt: number },
    now: number,
  ) {
    return slot.probeInFlight && now - slot.probeStartedAt < PROBE_LEASE_MS;
  }

  /**
   * Whether a ticket may still change this tab's state: admitted in the
   * current epoch and, for a probe, holding the latest probe grant.
   */
  #tabCurrent(state: HealthState, ticket: AdmissionTicket) {
    return (
      ticket.epoch === state.epoch &&
      (!ticket.probe ||
        (state.probeInFlight && ticket.probeId === state.probeId))
    );
  }

  /** The same for the engine-wide ban. */
  #sharedCurrent(shared: EngineBlockState, ticket: AdmissionTicket) {
    return (
      ticket.sharedEpoch === shared.epoch &&
      (!ticket.sharedProbe ||
        (shared.probeInFlight && ticket.sharedProbeId === shared.probeId))
    );
  }

  /**
   * Whether a probe generation the ticket held was superseded: a newer probe
   * was granted, or the probe already ended (its ban was lifted, escalated
   * or restored). Such a ticket must not change either breaker, so a late
   * report on one scope cannot undo or override the other scope's recovery.
   */
  #superseded(
    state: HealthState,
    shared: EngineBlockState,
    ticket: AdmissionTicket,
  ) {
    return (
      (ticket.probe &&
        !(state.probeInFlight && ticket.probeId === state.probeId)) ||
      (ticket.sharedProbe === true &&
        !(shared.probeInFlight && ticket.sharedProbeId === shared.probeId))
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
        banBaseMs: 0,
        probeInFlight: false,
        probeStartedAt: 0,
        probeId: 0,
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
      this.#probeBusy(state, now) ||
      shared.bannedUntil > now ||
      this.#probeBusy(shared, now)
    )
      return 0;
    return Math.floor(this.#refilledTokens(state, now));
  }

  /** The system clock can step back; that must not take tokens away. */
  #refilledTokens(state: HealthState, now: number) {
    const elapsed = Math.max(0, now - state.tokensUpdatedAt);
    return Math.min(
      BUCKET_CAPACITY,
      state.tokens + elapsed * BUCKET_REFILL_PER_MS,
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
      (probe && this.#probeBusy(state, now)) ||
      (sharedProbe && this.#probeBusy(shared, now))
    ) {
      return { allowed: false, reason: "probing" };
    }

    state.tokens = this.#refilledTokens(state, now);
    state.tokensUpdatedAt = now;

    if (state.tokens < 1) {
      return {
        allowed: false,
        reason: "rate-limited",
        retryAt: now + Math.ceil((1 - state.tokens) / BUCKET_REFILL_PER_MS),
      };
    }

    state.tokens -= 1;

    // Each grant gets a new generation, so the late report of a probe whose
    // lease expired cannot decide over its replacement.
    if (probe) {
      state.probeInFlight = true;
      state.probeStartedAt = now;
      state.probeId += 1;
    }

    if (sharedProbe) {
      shared.probeInFlight = true;
      shared.probeStartedAt = now;
      shared.probeId += 1;
    }

    return {
      allowed: true,
      probe: probe || sharedProbe,
      ticket: {
        epoch: state.epoch,
        probe,
        probeId: probe ? state.probeId : undefined,
        sharedEpoch: shared.epoch,
        sharedProbe,
        sharedProbeId: sharedProbe ? shared.probeId : undefined,
      },
    };
  }

  /** Frees the probe slots a ticket holds, for a run that ends unreported. */
  release(engine: EngineId, ticket: AdmissionTicket) {
    const state = this.#get(engine);
    const shared = this.blocks.get(engine);

    if (ticket.probe && this.#tabCurrent(state, ticket)) {
      state.probeInFlight = false;
    }

    if (ticket.sharedProbe && this.#sharedCurrent(shared, ticket)) {
      shared.probeInFlight = false;
    }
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

    if (this.#superseded(state, shared, ticket)) {
      return false;
    }

    // While an engine-wide ban is armed only its probe carries the current
    // epoch; anything admitted before the ban must not lift it.
    const lifted = this.#sharedCurrent(shared, ticket) && shared.banLevel > 0;

    if (lifted) {
      this.blocks.lift(engine);
    }

    if (!this.#tabCurrent(state, ticket)) {
      // Admitted before the current ban, or a superseded probe.
      return lifted;
    }

    state.consecutiveFailures = 0;
    state.banLevel = 0;
    state.banBaseMs = 0;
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

    if (this.#superseded(state, shared, ticket)) {
      // A newer probe decides, on both scopes.
      return false;
    }

    // A network-level block bans the engine on every tab; a failed shared
    // probe (of any kind) doubles that ban.
    if (
      this.#sharedCurrent(shared, ticket) &&
      (network || ticket.sharedProbe)
    ) {
      this.blocks.ban(
        engine,
        now,
        network && blockKind ? blockKind : shared.kind,
      );
      sharedBan = true;
    }

    if (!this.#tabCurrent(state, ticket)) {
      // A ban that started after this request was admitted already covers
      // it, or a newer probe decides instead.
      return sharedBan;
    }

    state.lastError = message;
    state.probeInFlight = false;
    state.consecutiveFailures += 1;

    let baseMs: number | undefined;

    if (network) {
      // The engine-wide ban covers the network. A failed probe of this
      // tab's own ban still doubles that ban, whether or not this failure
      // also started the engine-wide one: otherwise the tab would probe
      // again as soon as the (possibly shorter) engine-wide ban ends.
      if (!ticket.probe) {
        return sharedBan;
      }

      baseMs = BLOCK_BASE_BAN_MS[blockKind ?? "unexpected"];
    } else if (kind === "blocked") {
      baseMs = BLOCK_BASE_BAN_MS[blockKind ?? "unexpected"];
    } else if (ticket.probe || state.consecutiveFailures >= ERRORS_BEFORE_BAN) {
      baseMs = ERROR_BASE_BAN_MS;
    }

    if (baseMs === undefined) {
      return sharedBan;
    }

    if (state.banLevel > 0) {
      baseMs = Math.max(baseMs, state.banBaseMs);
    }

    const until = banUntil(now, baseMs, state.banLevel);
    state.bannedUntil = Math.max(state.bannedUntil, until);
    state.banLevel = Math.min(MAX_BAN_LEVEL, state.banLevel + 1);
    state.banBaseMs = baseMs;
    state.epoch += 1;
    return true;
  }

  /**
   * Records a network-level block that shared work (a warm-up or challenge
   * solve) received after every run waiting for it had already ended. Only
   * the engine-wide breaker changes, and only if no ban started since the
   * ticket was admitted: the first report bans, later ones (other waiters,
   * or a waiter's own `recordFailure`) find a newer epoch and change
   * nothing. Returns true when this started a ban.
   */
  recordNetworkBlock(
    engine: EngineId,
    ticket: AdmissionTicket,
    blockKind: BlockKind,
  ): boolean {
    const state = this.#get(engine);
    const shared = this.blocks.get(engine);

    if (
      !isNetworkBlock(blockKind) ||
      !this.blocks.covers(engine) ||
      this.#superseded(state, shared, ticket) ||
      !this.#sharedCurrent(shared, ticket)
    ) {
      return false;
    }

    this.blocks.ban(engine, this.#now(), blockKind);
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
