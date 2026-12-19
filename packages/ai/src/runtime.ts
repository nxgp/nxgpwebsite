import 'server-only'
import { createConsoleAlertSink, loadAlertConfig, type AlertSink } from './alerts'
import type { AuditSink } from './audit'
import {
  createBudgetGuard,
  describeBudgetConfig,
  loadBudgetConfig,
  unrecognizedBudgetVars,
} from './budget'
import { loadAiConfig, type AiConfig } from './config'
import {
  anthropicModelId,
  createAnthropicModelClient,
  createGatewayModelClient,
  type ModelClient,
} from './model'
import type { AiRuntime } from './run-feature'

/** Where the runtime reports its startup configuration. Defaults to the console. */
export interface RuntimeLogger {
  info(message: string): void
  warn(message: string): void
}

/** The client AI_PROVIDER names. Fails here, not on the first call, if it is not usable. */
function clientFor(config: AiConfig): ModelClient {
  if (config.provider === 'gateway') {
    return createGatewayModelClient({ apiKey: config.gatewayApiKey })
  }
  anthropicModelId(config.defaultModel)
  return createAnthropicModelClient({ apiKey: config.anthropicApiKey })
}

/**
 * Builds the runtime from environment variables. Pass `audit` from 1.4 once it
 * lands; until then use `createInMemoryAuditSink()`. Pass `modelClient` to
 * replace the one AI_PROVIDER names, for tests. Per-feature budgets come from
 * the environment; alertSink receives over-budget alerts (console stub by default).
 *
 * Call this ONCE per process, on first use, and keep the result on `globalThis` (see
 * the README). Each runtime owns its own in-memory spend counter, so a runtime built
 * per request or per job starts every time at zero and the cap never holds. Even then
 * the counter is not shared across server instances (for example on Vercel); a shared
 * counter is a follow-up. With AI_PROVIDER=gateway, a Gateway budget can be the hard
 * backstop; calls straight to Anthropic never pass it.
 *
 * Throws when the chosen provider's key is not set, so do not call it while a module loads:
 * `next build` loads every route, and CI has no key.
 *
 * When built, it logs the budget caps in force and warns about any `AI_BUDGET_*`
 * variable it does not recognise, so a mistyped name does not silently mean no cap.
 */
export function createAiRuntime(options: {
  audit: AuditSink
  env?: Record<string, string | undefined>
  modelClient?: ModelClient
  alertSink?: AlertSink
  logger?: RuntimeLogger
}): AiRuntime {
  const env = options.env ?? process.env
  const logger = options.logger ?? console
  const config = loadAiConfig(env)
  const budgetConfig = loadBudgetConfig(env)
  logger.info(`[nxgp/ai] AI budgets: ${describeBudgetConfig(budgetConfig)}`)
  for (const name of unrecognizedBudgetVars(env)) {
    logger.warn(
      `[nxgp/ai] ${name} is not a budget variable, so it is ignored. ` +
        'Use AI_BUDGET_DEFAULT_TOKENS_PER_DAY or AI_BUDGET_<FEATURE>_TOKENS_PER_DAY.',
    )
  }
  const alerts = options.alertSink ?? createConsoleAlertSink(loadAlertConfig(env))
  return {
    audit: options.audit,
    defaultModel: config.defaultModel,
    budget: createBudgetGuard({ config: budgetConfig, alerts }),
    modelClient: options.modelClient ?? clientFor(config),
  }
}
