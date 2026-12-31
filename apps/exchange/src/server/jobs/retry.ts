/**
 * The retry policy. The database clamps whatever the worker asks for (retry
 * 1..3600 s, attempts 1..10) and does the dead-letter move; the numbers are
 * chosen here. supabase/README.md lists them.
 */
export type RetryPolicy = {
  /** Attempts before a failing job is dead-lettered. The 5th failure is the last. */
  maxAttempts: number
  baseSeconds: number
  capSeconds: number
  /** Up to this fraction is added to the delay, so retries don't land together. */
  jitterRatio: number
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 5,
  baseSeconds: 30,
  capSeconds: 900,
  jitterRatio: 0.1,
}

/**
 * Seconds to wait after failed attempt `attempt` (1 is the first): the base
 * doubled each time, up to the cap, plus up to `jitterRatio` of it. At least 1.
 * `random` returns [0, 1).
 */
export function backoffSeconds(attempt: number, policy: RetryPolicy, random: () => number = Math.random): number {
  const raw = Math.min(policy.baseSeconds * 2 ** (Math.max(attempt, 1) - 1), policy.capSeconds)
  return Math.max(1, Math.round(raw * (1 + policy.jitterRatio * random())))
}

/** True when failed attempt `attempt` was the last one the policy allows. */
export function shouldGiveUp(attempt: number, policy: RetryPolicy): boolean {
  return attempt >= policy.maxAttempts
}
