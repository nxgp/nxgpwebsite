import 'server-only'
import type { Attributes } from '@opentelemetry/api'
import { LangfuseSpanProcessor } from '@langfuse/otel'
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node'
import type { SpanProcessor } from '@opentelemetry/sdk-trace-base'
import type { AiConfig, LangfuseConfig } from './config'

/** What a model call tells the trace tool about itself. */
export interface TraceMeta {
  /** Names the trace, for example `resume-parse`. */
  functionId: string
  /** Searchable trace metadata: feature, prompt version, AI call id. */
  metadata: Record<string, string>
  /** Pseudonymous user id for user-triggered calls. */
  userId?: string
}

/**
 * Span attributes Langfuse reads to name a trace and attach metadata. They are
 * plain OpenTelemetry attributes, so any other backend simply ignores them.
 */
export function traceAttributes(meta: TraceMeta): Attributes {
  const attributes: Attributes = { 'langfuse.trace.name': meta.functionId }
  for (const [key, value] of Object.entries(meta.metadata)) {
    attributes[`langfuse.trace.metadata.${key}`] = value
  }
  if (meta.userId) attributes['user.id'] = meta.userId
  return attributes
}

export function createLangfuseSpanProcessor(config: LangfuseConfig): SpanProcessor {
  return new LangfuseSpanProcessor({
    publicKey: config.publicKey,
    secretKey: config.secretKey,
    baseUrl: config.baseUrl,
    // Jobs run on serverless functions that can freeze right after returning, so
    // send each span straight away instead of batching.
    exportMode: 'immediate',
  })
}

export interface Tracing {
  /** False when Langfuse is not configured: AI calls still run and are logged. */
  enabled: boolean
  forceFlush(): Promise<void>
  shutdown(): Promise<void>
}

const disabled: Tracing = {
  enabled: false,
  forceFlush: async () => {},
  shutdown: async () => {},
}

/**
 * Registers a global OpenTelemetry tracer provider that exports AI spans to
 * Langfuse. Call it once at server start; in a Next.js app that is
 * `instrumentation.ts`, and only when `process.env.NEXT_RUNTIME === 'nodejs'`.
 * A second call returns the first registration. An app that already runs its own
 * provider should add `createLangfuseSpanProcessor(config)` to it instead.
 *
 * `spanProcessor` replaces the Langfuse one; tests use it to capture spans.
 */
export function registerTracing(
  config: Pick<AiConfig, 'langfuse'>,
  options: { spanProcessor?: SpanProcessor } = {},
): Tracing {
  if (!options.spanProcessor && !config.langfuse) return disabled
  if (registered) return registered

  const processor =
    options.spanProcessor ?? createLangfuseSpanProcessor(config.langfuse as LangfuseConfig)
  const provider = new NodeTracerProvider({ spanProcessors: [processor] })
  provider.register()
  registered = {
    enabled: true,
    forceFlush: () => provider.forceFlush(),
    shutdown: async () => {
      registered = null
      await provider.shutdown()
    },
  }
  return registered
}

let registered: Tracing | null = null
