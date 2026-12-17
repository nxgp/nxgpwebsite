import 'server-only'
import {
  context,
  propagation,
  ProxyTracerProvider,
  trace,
  type Attributes,
} from '@opentelemetry/api'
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
  /**
   * False when Langfuse is not configured, or the app already runs its own tracer
   * provider: AI calls still run and are logged.
   */
  enabled: boolean
  /** Never rejects: a trace tool outage is reported, and the AI work still counts. */
  forceFlush(): Promise<void>
  /** Never rejects, as above. */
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
 * A second call returns the first registration, also from another bundle. An app
 * that already runs its own provider should add `createLangfuseSpanProcessor(config)`
 * to it instead: only one can be registered, so this reports the clash and returns
 * with `enabled: false`.
 *
 * `spanProcessor` replaces the Langfuse one; tests use it to capture spans.
 */
export function registerTracing(
  config: Pick<AiConfig, 'langfuse'>,
  options: { spanProcessor?: SpanProcessor } = {},
): Tracing {
  if (!options.spanProcessor && !config.langfuse) return disabled
  if (shared[HANDLE]) return shared[HANDLE]

  const processor =
    options.spanProcessor ?? createLangfuseSpanProcessor(config.langfuse as LangfuseConfig)
  const provider = new NodeTracerProvider({ spanProcessors: [processor] })
  provider.register()
  // OpenTelemetry keeps the first provider and ignores later ones without an error.
  const active = trace.getTracerProvider()
  if (!(active instanceof ProxyTracerProvider) || active.getDelegate() !== provider) {
    console.error(
      'AI tracing is off: this app already has an OpenTelemetry provider. ' +
        'Add createLangfuseSpanProcessor(config) to that provider instead.',
    )
    return disabled
  }
  const tracing: Tracing = {
    enabled: true,
    forceFlush: () => provider.forceFlush().catch(report('send')),
    shutdown: async () => {
      // Already shut down: the global slots may belong to a newer registration.
      if (shared[HANDLE] !== tracing) return
      // Free the slots first, or a registration made meanwhile would be ignored.
      delete shared[HANDLE]
      trace.disable()
      context.disable()
      propagation.disable()
      await provider.shutdown().catch(report('finish sending'))
    },
  }
  shared[HANDLE] = tracing
  return tracing
}

// Next.js gives instrumentation.ts and the routes their own copy of this module, so
// the registration lives on globalThis, where every copy finds the same one.
const HANDLE = Symbol.for('nxgp.ai.tracing')
const shared = globalThis as { [HANDLE]?: Tracing }

/** The exporter rejects with one error or a list of them. */
const report = (action: string) => (error: unknown) => {
  const messages = [error].flat().map((e) => (e instanceof Error ? e.message : String(e)))
  console.error(`Could not ${action} the AI traces: ${messages.join('; ')}`)
}
