import 'server-only'
import type { AlertSink } from './alerts'

/**
 * Per-feature token budgets, enforced here because the AI Gateway cannot see our
 * feature names (spec §13 puts budgets at the Gateway; a Gateway budget will be set
 * as a hard backstop on top of these). Tokens are used because that is what every
 * model call reports. The window is one UTC day.
 *
 * Spend is kept in this process's memory. A restart resets it, and separate
 * server instances (for example on Vercel) do not share it, so this guard does not
 * enforce the cap across instances; a shared counter is a follow-up. Keep ONE guard
 * per process: build the runtime once (see createAiRuntime), because every guard
 * starts with a fresh counter. Calls that time out report no usage, so their
 * tokens are not counted.
 */

export interface BudgetConfig {
  /** Cap for any feature without its own. Undefined means no default cap. */
  defaultCapTokens: number | undefined
  /** Feature key (see `featureKey`, for example `RESUME_PARSE`) to its daily cap. */
  featureCapTokens: Record<string, number>
}

const DEFAULT_VAR = 'AI_BUDGET_DEFAULT_TOKENS_PER_DAY'
// The middle part is a feature key as `featureKey` makes them.
const FEATURE_VAR = /^AI_BUDGET_([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*)_TOKENS_PER_DAY$/

function parseCap(name: string, value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined
  const cap = Number(value)
  if (!Number.isSafeInteger(cap) || cap <= 0) {
    throw new Error(`${name} must be a positive whole number of tokens.`)
  }
  return cap
}

const FEATURE_NAME = /^[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*$/

/**
 * The one place a feature name becomes a key. The cap lookup (the env var name)
 * and the spend counter both use it, so `resume-parse` and `RESUME_PARSE` are
 * the same feature. A name must be letters and digits joined by single `-` or
 * `_`, starting with a letter; anything else is rejected.
 */
export function featureKey(name: string): string {
  if (!FEATURE_NAME.test(name)) {
    throw new Error(
      `Invalid feature name "${name}": use letters and digits joined by single "-" or "_", starting with a letter.`,
    )
  }
  return name.toUpperCase().replace(/-/g, '_')
}

/**
 * Reads caps from the environment only. `AI_BUDGET_DEFAULT_TOKENS_PER_DAY` is the
 * default; `AI_BUDGET_<FEATURE>_TOKENS_PER_DAY` overrides it for one feature,
 * with the feature name upper-cased and `-` written as `_`.
 */
export function loadBudgetConfig(
  env: Record<string, string | undefined> = process.env,
): BudgetConfig {
  const featureCapTokens: Record<string, number> = {}
  for (const [name, value] of Object.entries(env)) {
    const match = FEATURE_VAR.exec(name)
    if (!match || name === DEFAULT_VAR) continue
    const cap = parseCap(name, value)
    if (cap !== undefined) featureCapTokens[match[1]!] = cap
  }
  return { defaultCapTokens: parseCap(DEFAULT_VAR, env[DEFAULT_VAR]), featureCapTokens }
}

/**
 * Variables that start with `AI_BUDGET_` (in any case) but are not a budget
 * variable this layer reads, for example one missing `_PER_DAY`, written in lower
 * case or with a double `_`. Without a warning they would be ignored silently and
 * leave the feature with no cap. A misspelled prefix (say `AI_BUGDET_`) cannot be
 * told apart from an unrelated variable, so it is not caught.
 */
export function unrecognizedBudgetVars(
  env: Record<string, string | undefined> = process.env,
): string[] {
  return Object.keys(env)
    .filter((name) => name.toUpperCase().startsWith('AI_BUDGET_') && !FEATURE_VAR.test(name))
    .sort()
}

/**
 * The caps in force, in one line for the startup log: feature keys and numbers
 * only. A misspelled feature name shows up here under its misspelled key.
 */
export function describeBudgetConfig(config: BudgetConfig): string {
  const features = Object.entries(config.featureCapTokens).sort(([a], [b]) => a.localeCompare(b))
  if (config.defaultCapTokens === undefined && features.length === 0) {
    return 'no caps set, so no feature has a daily token budget'
  }
  const fallback =
    config.defaultCapTokens === undefined ? 'none' : `${config.defaultCapTokens} tokens/day`
  return [`default ${fallback}`, ...features.map(([key, cap]) => `${key} ${cap} tokens/day`)].join(
    ', ',
  )
}

export class BudgetExceededError extends Error {
  constructor(
    readonly feature: string,
    readonly usedTokens: number,
    readonly capTokens: number,
  ) {
    super(`Daily AI budget for "${feature}" is used up (${usedTokens} of ${capTokens} tokens).`)
    this.name = 'BudgetExceededError'
  }
}

export interface BudgetGuard {
  /** Throws BudgetExceededError if the feature is at or over its cap. */
  check(feature: string): Promise<void>
  /** Adds the tokens a call used. Called for failed calls too: tokens were spent. */
  record(feature: string, usage: { inputTokens?: number; outputTokens?: number } | null): void
}

const DEFAULT_ALERT_TIMEOUT_MS = 5_000

/** A NaN or infinite count from a provider would block the feature for the whole day. */
const countable = (tokens: number | undefined) =>
  tokens !== undefined && Number.isFinite(tokens) && tokens > 0 ? tokens : 0

export function createBudgetGuard(options: {
  config: BudgetConfig
  alerts: AlertSink
  /** How long to wait for an alert to be sent before giving up. Default 5000 ms. */
  alertTimeoutMs?: number
  /** For tests. */
  now?: () => Date
}): BudgetGuard {
  const now = options.now ?? (() => new Date())
  const alertTimeoutMs = options.alertTimeoutMs ?? DEFAULT_ALERT_TIMEOUT_MS
  const spent = new Map<string, number>() // `${period}|${feature}` -> tokens
  const alerted = new Set<string>() // one alert per feature per period
  const period = () => now().toISOString().slice(0, 10)

  const capFor = (key: string) =>
    options.config.featureCapTokens[key] ?? options.config.defaultCapTokens

  return {
    async check(feature) {
      const name = featureKey(feature)
      const cap = capFor(name)
      if (cap === undefined) return
      const today = period()
      const key = `${today}|${name}`
      const used = spent.get(key) ?? 0
      if (used < cap) return

      if (!alerted.has(key)) {
        // Mark first so concurrent blocked calls do not alert twice. If the send
        // fails it is not retried that day: the failure is reported on the console.
        alerted.add(key)
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          // A sink that never settles must not hang the call, so the wait has a limit.
          const sent = Promise.resolve().then(() =>
            options.alerts.send({
              kind: 'budget_exceeded',
              feature,
              period: today,
              usedTokens: used,
              capTokens: cap,
              at: now().toISOString(),
            }),
          )
          sent.catch(() => {}) // a late failure after the timeout is already reported
          await Promise.race([
            sent,
            new Promise<never>((_, fail) => {
              timer = setTimeout(
                () => fail(new Error(`Alert send timed out after ${alertTimeoutMs} ms`)),
                alertTimeoutMs,
              )
            }),
          ])
        } catch (error) {
          // The call is blocked either way; a failed alert must not hide that.
          console.error(`Could not send the budget alert for "${feature}":`, error)
        } finally {
          clearTimeout(timer)
        }
      }
      throw new BudgetExceededError(feature, used, cap)
    },
    record(feature, usage) {
      const tokens = countable(usage?.inputTokens) + countable(usage?.outputTokens)
      const key = `${period()}|${featureKey(feature)}`
      spent.set(key, (spent.get(key) ?? 0) + tokens)
    },
  }
}
