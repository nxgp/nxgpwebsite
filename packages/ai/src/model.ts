import 'server-only'
import { OpenTelemetry } from '@ai-sdk/otel'
import { createGateway, generateText, Output, RetryError, type LanguageModel } from 'ai'
import type { z } from 'zod'
import { traceAttributes, type TraceMeta } from './tracing'

/**
 * The model client is deliberately thin: one method, no AI SDK types in its
 * signature. To move to direct provider SDKs, write another ModelClient.
 */

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'file'; data: Uint8Array; mediaType: string }

export interface ModelRequest {
  /** Gateway model id, for example `anthropic/claude-sonnet-5.5`. */
  model: string
  system: string
  content: ContentPart[]
  /** The shape the model must return. */
  schema: z.ZodType
  /** Upper bound on the answer length, in tokens. */
  maxOutputTokens: number
  /** Aborted when the feature's time limit passes. Clients must stop work on it. */
  signal: AbortSignal
  trace: TraceMeta & {
    /** When false, prompt and response text are left out of the trace. */
    recordContent: boolean
  }
}

export interface ModelResult {
  /** Not trusted yet: runFeature validates it against the feature's schema. */
  output: unknown
  usage: { inputTokens?: number; outputTokens?: number }
}

export interface ModelClient {
  generate(request: ModelRequest): Promise<ModelResult>
}

/**
 * A model call that failed, without the content. The AI SDK's own errors carry the
 * full answer or the full request, so anyone who logs one whole (Next.js does, for
 * an error nobody catches) would write a résumé to the server log. This keeps only
 * what is safe to log, so it has no `cause` on purpose.
 */
export class AiModelError extends Error {
  /** Tokens the call spent, when the model answered at all. */
  readonly usage?: ModelResult['usage']
  readonly finishReason?: string
  /** HTTP status from the provider, when it refused the call. */
  readonly statusCode?: number

  constructor(error: unknown, result?: { usage: ModelResult['usage']; finishReason: string }) {
    const { usage, finishReason } = (result ?? error ?? {}) as Partial<AiModelError>
    const source = RetryError.isInstance(error) ? error.lastError : error
    const { statusCode } = (source ?? {}) as Partial<AiModelError>
    const message = error instanceof Error ? error.message : 'The model call failed.'
    // "length" is an answer cut off at maxOutputTokens, "content-filter" a refused one.
    const reason = finishReason && finishReason !== 'stop' ? ` (finish reason: ${finishReason})` : ''
    super(message + reason)
    this.name = 'AiModelError'
    if (usage) {
      this.usage = { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }
    }
    this.finishReason = finishReason
    this.statusCode = statusCode
  }
}

export interface GatewayModelClientOptions {
  apiKey: string | undefined
  /** Swap the model lookup, for tests. Defaults to the Vercel AI Gateway. */
  resolveModel?: (id: string) => LanguageModel
}

export function createGatewayModelClient(options: GatewayModelClientOptions): ModelClient {
  let resolveModel = options.resolveModel
  if (!resolveModel) {
    if (!options.apiKey) {
      throw new Error('AI_GATEWAY_API_KEY is not set, so the AI Gateway cannot be called.')
    }
    resolveModel = createGateway({ apiKey: options.apiKey })
  }
  const resolve = resolveModel

  return {
    async generate(request) {
      const result = await generateText({
        model: resolve(request.model),
        instructions: request.system,
        messages: [{ role: 'user', content: request.content }],
        output: Output.object({ schema: request.schema }),
        maxOutputTokens: request.maxOutputTokens,
        abortSignal: request.signal,
        telemetry: {
          functionId: request.trace.functionId,
          recordInputs: request.trace.recordContent,
          recordOutputs: request.trace.recordContent,
          // A per-call integration carries this call's labels without any
          // process-wide setup. Spans go to whatever tracer provider is registered.
          integrations: [
            new OpenTelemetry({ enrichSpan: () => traceAttributes(request.trace) }),
          ],
        },
      }).catch((error: unknown) => {
        throw new AiModelError(error)
      })
      let output: unknown
      try {
        // Reading it throws when the model returned nothing usable.
        output = result.output
      } catch (error) {
        throw new AiModelError(error, result)
      }
      return {
        output,
        usage: {
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
        },
      }
    },
  }
}
