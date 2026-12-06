import 'server-only'
import { createConsoleAlertSink, loadAlertConfig, type AlertSink } from './alerts'
import type { AuditSink } from './audit'
import { createBudgetGuard, loadBudgetConfig } from './budget'
import { loadAiConfig } from './config'
import { createGatewayModelClient, type ModelClient } from './model'
import type { AiRuntime } from './run-feature'

/**
 * Builds the runtime from environment variables. Pass `audit` from 1.4 once it
 * lands; until then use `createInMemoryAuditSink()`. Pass `modelClient` to
 * replace the Vercel AI Gateway client, for tests. Per-feature budgets come from
 * the environment; alertSink receives over-budget alerts (console stub by default).
 */
export function createAiRuntime(options: {
  audit: AuditSink
  env?: Record<string, string | undefined>
  modelClient?: ModelClient
  alertSink?: AlertSink
}): AiRuntime {
  const config = loadAiConfig(options.env)
  const alerts =
    options.alertSink ?? createConsoleAlertSink(loadAlertConfig(options.env))
  return {
    audit: options.audit,
    defaultModel: config.defaultModel,
    budget: createBudgetGuard({ config: loadBudgetConfig(options.env), alerts }),
    modelClient:
      options.modelClient ?? createGatewayModelClient({ apiKey: config.gatewayApiKey }),
  }
}
