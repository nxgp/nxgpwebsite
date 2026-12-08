import 'server-only'
import type { AuditSink } from './audit'
import { loadAiConfig } from './config'
import { createGatewayModelClient, type ModelClient } from './model'
import type { AiRuntime } from './run-feature'

/**
 * Builds the runtime from environment variables. Pass `audit` from 1.4 once it
 * lands; until then use `createInMemoryAuditSink()`. Pass `modelClient` to
 * replace the Vercel AI Gateway client, for tests.
 */
export function createAiRuntime(options: {
  audit: AuditSink
  env?: Record<string, string | undefined>
  modelClient?: ModelClient
}): AiRuntime {
  const config = loadAiConfig(options.env)
  return {
    audit: options.audit,
    defaultModel: config.defaultModel,
    modelClient:
      options.modelClient ?? createGatewayModelClient({ apiKey: config.gatewayApiKey }),
  }
}
