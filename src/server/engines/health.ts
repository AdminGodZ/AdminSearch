// Per-engine health: latency and success EWMAs, a local token bucket, and a
// circuit breaker. A challenge page bans the engine with exponential
// backoff; after the ban one probe request is let through (half-open). A
// successful probe closes the circuit, a failed one doubles the ban.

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
  tokens: number;
  tokensUpdatedAt: number;
  lastError?: string;
};

export type Admission =
  | { allowed: true; probe: boolean }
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

  #get(engine: EngineId): HealthState {
    let state = this.#states.get(engine);

    if (!state) {
      state = {
        successRate: 1,
        consecutiveFailures: 0,
        bannedUntil: 0,
        banLevel: 0,
        probeInFlight: false,
        tokens: BUCKET_CAPACITY,
        tokensUpdatedAt: this.#now(),
      };
      this.#states.set(engine, state);
    }

    return state;
  }

  /**
   * Decides whether a request may go to the engine now and, if so, takes a
   * token. Interactive searches skip an engine rather than wait for it.
   */
  admit(engine: EngineId): Admission {
    const state = this.#get(engine);
    const now = this.#now();

    if (state.bannedUntil > now) {
      return { allowed: false, reason: "banned", retryAt: state.bannedUntil };
    }

    const probe = state.banLevel > 0;

    if (probe && state.probeInFlight) {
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

    return { allowed: true, probe };
  }

  recordSuccess(engine: EngineId, latencyMs: number) {
    const state = this.#get(engine);
    state.latencyEwmaMs =
      state.latencyEwmaMs === undefined
        ? latencyMs
        : state.latencyEwmaMs +
          LATENCY_ALPHA * (latencyMs - state.latencyEwmaMs);
    state.successRate += SUCCESS_ALPHA * (1 - state.successRate);
    state.consecutiveFailures = 0;
    state.banLevel = 0;
    state.bannedUntil = 0;
    state.probeInFlight = false;
    state.lastError = undefined;
  }

  recordFailure(
    engine: EngineId,
    kind: FailureKind,
    message: string,
    blockKind?: BlockKind,
  ) {
    const state = this.#get(engine);
    const now = this.#now();
    const wasProbe = state.probeInFlight;
    state.successRate += SUCCESS_ALPHA * (0 - state.successRate);
    state.consecutiveFailures += 1;
    state.probeInFlight = false;
    state.lastError = message;

    let baseMs: number | undefined;

    if (kind === "blocked") {
      baseMs = BLOCK_BASE_BAN_MS[blockKind ?? "unexpected"];
    } else if (wasProbe || state.consecutiveFailures >= ERRORS_BEFORE_BAN) {
      baseMs = ERROR_BASE_BAN_MS;
    }

    if (baseMs === undefined) {
      return;
    }

    const banMs = Math.min(MAX_BAN_MS, baseMs * 2 ** state.banLevel);
    // Up to 10% jitter so a restarted process does not probe in lockstep.
    state.bannedUntil = now + banMs + Math.floor(Math.random() * banMs * 0.1);
    state.banLevel += 1;
  }

  /** Releases a half-open probe slot when a request ends without a verdict (e.g. aborted). */
  releaseProbe(engine: EngineId) {
    this.#get(engine).probeInFlight = false;
  }

  /** Higher is better: success rate divided by typical latency. */
  rank(engine: EngineId) {
    const state = this.#get(engine);
    return state.successRate / Math.max(50, state.latencyEwmaMs ?? 500);
  }

  snapshot(engine: EngineId): EngineHealthSnapshot {
    const state = this.#get(engine);
    const now = this.#now();
    const banned = state.bannedUntil > now;

    return {
      engine,
      state: banned ? "banned" : state.banLevel > 0 ? "probing" : "ok",
      latencyEwmaMs:
        state.latencyEwmaMs === undefined
          ? undefined
          : Math.round(state.latencyEwmaMs),
      successRate: Math.round(state.successRate * 1000) / 1000,
      consecutiveFailures: state.consecutiveFailures,
      bannedUntil: banned
        ? new Date(state.bannedUntil).toISOString()
        : undefined,
      banLevel: state.banLevel,
      lastError: state.lastError,
    };
  }
}
