import 'server-only'
import type { AuditSink } from './audit'
import { loadAiConfig, type AiConfig } from './config'
import {
  anthropicModelId,
  createAnthropicModelClient,
  createGatewayModelClient,
  type ModelClient,
} from './model'
import type { AiRuntime } from './run-feature'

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
 * replace the one AI_PROVIDER names, for tests.
 *
 * Throws when the chosen provider's key is not set, so build it on first use and not while
 * a module loads: `next build` loads every route, and CI has no key (see the README).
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
    modelClient: options.modelClient ?? clientFor(config),
  }
}
