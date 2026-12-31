// Per-engine health: latency and success EWMAs, a local token bucket, and a
// circuit breaker. A challenge page bans the engine with exponential
// backoff; after the ban one probe request is let through (half-open). A
// successful probe closes the circuit, a failed one doubles the ban.
//
// Every admission carries a ticket with the ban epoch it was admitted in.
// Requests that were already in flight when a ban started cannot lift,
// shorten or escalate that ban when they finish.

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
const MAX_BAN_LEVEL = 32;

/** Bucket: a short burst is fine, sustained traffic is paced. */
const BUCKET_CAPACITY = 6;
const BUCKET_REFILL_PER_MS = 1 / 2_000;
/** A probe that never reports back frees its slot after this long. */
const PROBE_LEASE_MS = 60_000;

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
};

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

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  #probeBusy(
    slot: { probeInFlight: boolean; probeStartedAt: number },
    now: number,
  ) {
    return slot.probeInFlight && now - slot.probeStartedAt < PROBE_LEASE_MS;
  }

  /**
   * Whether a ticket may still change the state: admitted in the current
   * epoch and, for a probe, holding the latest probe grant.
   */
  #isCurrent(state: HealthState, ticket: AdmissionTicket) {
    return (
      ticket.epoch === state.epoch &&
      (!ticket.probe ||
        (state.probeInFlight && ticket.probeId === state.probeId))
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
    const now = this.#now();
    if (state.bannedUntil > now || this.#probeBusy(state, now)) return 0;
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
    const now = this.#now();

    if (state.bannedUntil > now) {
      return { allowed: false, reason: "banned", retryAt: state.bannedUntil };
    }

    const probe = state.banLevel > 0;

    if (probe && this.#probeBusy(state, now)) {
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

    return {
      allowed: true,
      probe,
      ticket: {
        epoch: state.epoch,
        probe,
        probeId: probe ? state.probeId : undefined,
      },
    };
  }

  recordSuccess(engine: EngineId, latencyMs: number, ticket: AdmissionTicket) {
    const state = this.#get(engine);
    state.latencyEwmaMs =
      state.latencyEwmaMs === undefined
        ? latencyMs
        : state.latencyEwmaMs +
          LATENCY_ALPHA * (latencyMs - state.latencyEwmaMs);
    state.successRate += SUCCESS_ALPHA * (1 - state.successRate);

    // Admitted before the current ban, or a superseded probe.
    if (!this.#isCurrent(state, ticket)) return;

    state.consecutiveFailures = 0;
    state.banLevel = 0;
    state.banBaseMs = 0;
    state.bannedUntil = 0;
    state.probeInFlight = false;
    state.lastError = undefined;
  }

  /**
   * Returns true when this failure started a new ban. `pauseMs` replaces the
   * usual length of the first ban for a block.
   */
  recordFailure(
    engine: EngineId,
    ticket: AdmissionTicket,
    kind: FailureKind,
    message: string,
    blockKind?: BlockKind,
    pauseMs?: number,
  ): boolean {
    const state = this.#get(engine);
    const now = this.#now();
    state.successRate += SUCCESS_ALPHA * (0 - state.successRate);

    // A ban that started after this request was admitted already covers it,
    // or a newer probe decides instead.
    if (!this.#isCurrent(state, ticket)) return false;

    state.lastError = message;
    state.probeInFlight = false;
    state.consecutiveFailures += 1;

    let baseMs: number | undefined;

    if (kind === "blocked") {
      baseMs = pauseMs ?? BLOCK_BASE_BAN_MS[blockKind ?? "unexpected"];
    } else if (ticket.probe || state.consecutiveFailures >= ERRORS_BEFORE_BAN) {
      baseMs = ERROR_BASE_BAN_MS;
    }

    if (baseMs === undefined) return false;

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

  /** Higher is better: success rate divided by typical latency. */
  rank(engine: EngineId) {
    const state = this.#get(engine);
    return state.successRate / Math.max(50, state.latencyEwmaMs ?? 500);
  }

  snapshot(engine: EngineId): EngineHealthSnapshot {
    const state = this.#get(engine);
    const { bannedUntil, banLevel } = state;
    const banned = bannedUntil > this.#now();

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
