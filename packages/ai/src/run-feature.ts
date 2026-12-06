import 'server-only'
import type { z } from 'zod'
import type { Actor, AiCallRecord, AuditSink, CitedSource } from './audit'
import type { BudgetGuard } from './budget'
import { newId } from './ids'
import type { ContentPart, ModelClient, ModelResult } from './model'

/** A prompt lives in its own versioned file under `src/prompts/`. */
export interface Prompt {
  id: string
  /** Bump on every wording change: it is logged with every call. */
  version: string
  system: string
}

export interface FeatureDefinition<O> {
  /** Stable name used in logs and as the trace name, for example `resume-parse`. */
  name: string
  prompt: Prompt
  /** The only shape the model's answer may take. Anything else fails the call. */
  schema: z.ZodType<O>
  /** Gateway model id. Defaults to the runtime's default model. */
  model?: string
  /**
   * Whether prompt and response text go to the trace tool. Turn off for features
   * that handle personal data until retention is decided. The AI call log is
   * separate: it records whatever `input` the feature passes to runFeature.
   */
  traceContent: boolean
}

export interface AiRuntime {
  modelClient: ModelClient
  audit: AuditSink
  defaultModel: string
  /** Per-feature budgets. When set, checked before every call. */
  budget?: BudgetGuard
}

export interface FeatureRequest<O> {
  actor: Actor
  /** What goes to the model. */
  content: ContentPart[]
  /**
   * JSON-safe description of the input for the call log. Reference large or
   * sensitive files by path and hash rather than copying them.
   */
  input: unknown
  /** The records the validated output was built from. */
  cite: (output: O) => CitedSource[]
}

export interface FeatureResult<O> {
  output: O
  /** Id of the call log record, also attached to the trace. */
  callId: string
}

const MAX_ERROR_LENGTH = 500

/**
 * The one entry point for AI calls. Every call: runs against the validated
 * schema, is traced, and writes one log record (model, prompt version, inputs,
 * outputs, cited sources), whether it succeeds or fails.
 *
 * Before each call the feature's budget is checked (see budget.ts). A blocked
 * call never reaches the model; it is logged as a failed call.
 *
 * If the log of a successful call cannot be written, the call fails: no output
 * leaves unlogged. If the log of a failed call cannot be written, the original
 * error is thrown and the logging failure is reported with console.error.
 */
export async function runFeature<O>(
  runtime: AiRuntime,
  feature: FeatureDefinition<O>,
  request: FeatureRequest<O>,
): Promise<FeatureResult<O>> {
  const callId = newId('aic')
  const model = feature.model ?? runtime.defaultModel
  const startedAt = new Date()

  const base = {
    id: callId,
    feature: feature.name,
    promptId: feature.prompt.id,
    promptVersion: feature.prompt.version,
    model,
    actor: request.actor,
    input: request.input,
  }
  const finish = (
    outcome: Pick<AiCallRecord, 'status' | 'output' | 'sources' | 'usage' | 'error'>,
  ): AiCallRecord => ({
    ...base,
    ...outcome,
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
  })

  let result: ModelResult | undefined
  let output: O
  let record: AiCallRecord
  try {
    // Before anything is sent: a feature over its cap is blocked and the team alerted.
    await runtime.budget?.check(feature.name)
    result = await runtime.modelClient.generate({
      model,
      system: feature.prompt.system,
      content: request.content,
      schema: feature.schema,
      trace: {
        functionId: feature.name,
        metadata: {
          feature: feature.name,
          promptId: feature.prompt.id,
          promptVersion: feature.prompt.version,
          aiCallId: callId,
        },
        userId: request.actor.type === 'user' ? request.actor.id : undefined,
        recordContent: feature.traceContent,
      },
    })
    runtime.budget?.record(feature.name, result.usage ?? null)
    // Validate here too, so a different ModelClient cannot skip the schema.
    output = feature.schema.parse(result.output)
    record = finish({
      status: 'ok',
      output,
      sources: request.cite(output),
      usage: result.usage,
      error: null,
    })
  } catch (error) {
    // Tokens were spent even if the answer was rejected, so keep the usage.
    const failed = finish({
      status: 'error',
      output: null,
      sources: [],
      usage: result?.usage ?? null,
      error: describeError(error),
    })
    // The original error matters more than a second failure while logging it,
    // but that second failure must not vanish silently.
    await runtime.audit.logAiCall(failed).catch((logError: unknown) => {
      console.error(`Could not write the AI call log for failed call ${callId}:`, logError)
    })
    throw error
  }

  await runtime.audit.logAiCall(record)
  return { output, callId }
}

function describeError(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return text.slice(0, MAX_ERROR_LENGTH)
}
