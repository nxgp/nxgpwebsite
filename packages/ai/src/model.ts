import 'server-only'
import { OpenTelemetry } from '@ai-sdk/otel'
import { createGateway, generateText, Output, type LanguageModel } from 'ai'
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
      })
      return {
        output: result.output,
        usage: {
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
        },
      }
    },
  }
}
