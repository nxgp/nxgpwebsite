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
  /**
   * The only shape the model's answer may take. Anything else fails the call. The
   * answer is checked twice (by the AI SDK and in runFeature), so the schema must
   * not change it. The type refuses defaults and transforms to another type. One
   * that keeps the type compiles but would run twice, so do not use it.
   */
  schema: z.ZodType<O, O>
  /** Gateway model id. Defaults to the runtime's default model. */
  model?: string
  /** Upper bound on the answer length, in tokens. Defaults to DEFAULT_MAX_OUTPUT_TOKENS. */
  maxOutputTokens?: number
  /** Time limit for the model call, in milliseconds. Defaults to DEFAULT_TIMEOUT_MS. */
  timeoutMs?: number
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

/** Room for a long structured answer, yet a hard stop on a runaway one. */
export const DEFAULT_MAX_OUTPUT_TOKENS = 4096
/** A structured answer from a PDF can take a while, but a job should never hang. */
export const DEFAULT_TIMEOUT_MS = 60_000

const MAX_ERROR_LENGTH = 500

export class AiTimeoutError extends Error {
  constructor(feature: string, timeoutMs: number) {
    super(`AI call for "${feature}" timed out after ${timeoutMs} ms`)
    this.name = 'AiTimeoutError'
  }
}

function positiveInteger(value: number, name: string, feature: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} for "${feature}" must be a positive integer, got ${value}`)
  }
  return value
}

/**
 * The one entry point for AI calls. Every call: runs against the validated
 * schema, is traced, and writes one log record (model, prompt version, inputs,
 * outputs, cited sources), whether it succeeds or fails.
 *
 * Before each call the feature's budget is checked (see budget.ts). A blocked
 * call never reaches the model; it is logged as a failed call.
 *
 * Each call has an output length cap and a time limit, both set per feature. A
 * call that runs out of time fails with AiTimeoutError and is logged as failed.
 * The time limit covers the model call only, not the budget check. A timed-out call
 * reports no token usage, so its tokens are not counted against the budget.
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
  const maxOutputTokens = positiveInteger(
    feature.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
    'maxOutputTokens',
    feature.name,
  )
  const timeoutMs = positiveInteger(
    feature.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    'timeoutMs',
    feature.name,
  )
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

  const controller = new AbortController()
  const timeoutError = new AiTimeoutError(feature.name, timeoutMs)
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined

  let result: ModelResult | undefined
  let output: O
  let record: AiCallRecord
  try {
    // Before anything is sent: a feature over its cap is blocked and the team alerted.
    await runtime.budget?.check(feature.name)

    // The time limit is enforced twice: the signal tells the client to stop, and
    // the race guarantees the job gets an answer even if a client ignores it.
    // The timer starts after the budget check so a slow alert cannot use it up.
    const deadline = new Promise<never>((_, fail) => {
      timer = setTimeout(() => {
        timedOut = true
        controller.abort(timeoutError)
        fail(timeoutError)
      }, timeoutMs)
    })
    result = await Promise.race([
      runtime.modelClient.generate({
        model,
        system: feature.prompt.system,
        content: request.content,
        schema: feature.schema,
        maxOutputTokens,
        signal: controller.signal,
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
      }),
      deadline,
    ])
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
  } catch (caught) {
    // An abort surfaces as an AbortError from the client; report it as the timeout.
    const error = timedOut ? timeoutError : caught
    // Tokens were spent even if the answer was rejected, so keep the usage. It comes
    // from the result when the model answered (already counted above), or from the
    // error when the client attached it, as AiModelError does (counted here).
    // A call that times out has no usage: the provider may still bill the tokens,
    // but we cannot see them, so they are NOT counted against the budget.
    let usage = result?.usage ?? null
    if (!result && !timedOut) {
      usage = usageFromError(caught)
      if (usage) runtime.budget?.record(feature.name, usage)
    }
    const failed = finish({
      status: 'error',
      output: null,
      sources: [],
      usage,
      error: describeError(error),
    })
    // The original error matters more than a second failure while logging it,
    // but that second failure must not vanish silently.
    try {
      await runtime.audit.logAiCall(failed)
    } catch (logError) {
      console.error(`Could not write the AI call log for failed call ${callId}:`, logError)
    }
    throw error
  } finally {
    clearTimeout(timer)
  }

  await runtime.audit.logAiCall(record)
  return { output, callId }
}

/**
 * Token usage the model client attached to an error, or null. Checked by shape, not by
 * class, so it works for any error that carries usage.
 */
function usageFromError(error: unknown): ModelResult['usage'] | null {
  const usage = (error as { usage?: unknown } | null)?.usage
  if (typeof usage !== 'object' || usage === null) return null
  const { inputTokens, outputTokens } = usage as Record<string, unknown>
  const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
  if (!valid(inputTokens) && !valid(outputTokens)) return null
  return {
    ...(valid(inputTokens) ? { inputTokens } : {}),
    ...(valid(outputTokens) ? { outputTokens } : {}),
  }
}

function describeError(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return text.slice(0, MAX_ERROR_LENGTH)
}
