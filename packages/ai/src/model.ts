import 'server-only'
import { createAnthropic } from '@ai-sdk/anthropic'
import { OpenTelemetry } from '@ai-sdk/otel'
import { createGateway, generateText, Output, RetryError, type LanguageModel } from 'ai'
import type { z } from 'zod'
import { traceAttributes, type TraceMeta } from './tracing'

/**
 * The model client is deliberately thin: one method, no AI SDK types in its
 * signature. Calls go to Anthropic or through the Vercel AI Gateway, whichever
 * AI_PROVIDER names; both take the same model ids and behave the same here.
 */

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'file'; data: Uint8Array; mediaType: string }

export interface ModelRequest {
  /** Model id, for example `anthropic/claude-haiku-5.5`, whichever provider is used. */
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
  return sdkModelClient(resolveModel)
}

/** Fixed, so that a stray ANTHROPIC_BASE_URL cannot send the key and a résumé elsewhere. */
const ANTHROPIC_URL = 'https://api.anthropic.com/v1'

/**
 * Anthropic's own name for a model id: `anthropic/claude-haiku-5.5` is
 * `claude-haiku-5-5` there. Throws for another company's model.
 */
export function anthropicModelId(id: string): string {
  const name = id.replace(/^anthropic\//, '')
  if (!/^claude-[a-z0-9.-]+$/.test(name)) {
    throw new Error(
      `"${id}" is not an Anthropic model. Choose one, or set AI_PROVIDER=gateway to use it.`,
    )
  }
  return name.replaceAll('.', '-')
}

export interface AnthropicModelClientOptions {
  apiKey: string | undefined
  /** Replaces the network call, for tests. */
  fetch?: typeof globalThis.fetch
}

export function createAnthropicModelClient(options: AnthropicModelClientOptions): ModelClient {
  if (!options.apiKey) {
    throw new Error('ANTHROPIC_API_KEY is not set, so Anthropic cannot be called.')
  }
  const anthropic = createAnthropic({
    apiKey: options.apiKey,
    baseURL: ANTHROPIC_URL,
    fetch: options.fetch,
  })
  return sdkModelClient((id) => anthropic(anthropicModelId(id)))
}

/** The shared part: one structured call through the AI SDK, traced, with safe errors. */
function sdkModelClient(resolve: (id: string) => LanguageModel): ModelClient {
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
