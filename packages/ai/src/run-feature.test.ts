import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createInMemoryAuditSink, type Actor } from './audit'
import {
  AiTimeoutError,
  DEFAULT_MAX_OUTPUT_TOKENS,
  runFeature,
  type AiRuntime,
  type FeatureDefinition,
} from './run-feature'
import { fakeModelClient } from './test/fakes'

const feature: FeatureDefinition<{ answer: string }> = {
  name: 'demo',
  prompt: { id: 'demo', version: 'v7', system: 'Answer.' },
  schema: z.object({ answer: z.string() }).strict(),
  traceContent: true,
}
const user: Actor = { type: 'user', id: 'usr_01TEST' }

const makeRequest = (actor: Actor = user) => ({
  actor,
  content: [{ type: 'text' as const, text: 'hello' }],
  input: { question: 'hello' },
  cite: () => [{ kind: 'record', ref: 'rec_1' }],
})

function setup(output: unknown) {
  const audit = createInMemoryAuditSink()
  const modelClient = fakeModelClient(output)
  const runtime: AiRuntime = { modelClient, audit, defaultModel: 'test/default-model' }
  return { audit, modelClient, runtime }
}

describe('runFeature', () => {
  it('logs model, prompt version, inputs, outputs and cited sources', async () => {
    const { audit, runtime } = setup({ answer: 'hi' })

    const result = await runFeature(runtime, feature, makeRequest())

    expect(result.output).toEqual({ answer: 'hi' })
    expect(result.callId).toMatch(/^aic_/)
    expect(audit.aiCalls).toHaveLength(1)
    expect(audit.aiCalls[0]).toMatchObject({
      id: result.callId,
      feature: 'demo',
      promptId: 'demo',
      promptVersion: 'v7',
      model: 'test/default-model',
      actor: user,
      status: 'ok',
      input: { question: 'hello' },
      output: { answer: 'hi' },
      sources: [{ kind: 'record', ref: 'rec_1' }],
      usage: { inputTokens: 100, outputTokens: 50 },
      error: null,
    })
  })

  it('sends the prompt, schema and trace labels to the model client', async () => {
    const { modelClient, runtime } = setup({ answer: 'hi' })

    const { callId } = await runFeature(
      runtime,
      { ...feature, model: 'test/other-model' },
      makeRequest(),
    )

    expect(modelClient.requests).toHaveLength(1)
    expect(modelClient.requests[0]).toMatchObject({
      model: 'test/other-model',
      system: 'Answer.',
      trace: {
        functionId: 'demo',
        userId: 'usr_01TEST',
        recordContent: true,
        metadata: { feature: 'demo', promptVersion: 'v7', aiCallId: callId },
      },
    })
  })

  it('does not attach a user id to the trace for a system job', async () => {
    const { modelClient, runtime } = setup({ answer: 'hi' })

    await runFeature(runtime, feature, makeRequest({ type: 'system', id: 'job:demo' }))

    expect(modelClient.requests[0]?.trace.userId).toBeUndefined()
  })

  it('rejects an answer that does not match the schema, and logs the failure', async () => {
    const { audit, runtime } = setup({ answer: 'hi', score: 99 })

    await expect(runFeature(runtime, feature, makeRequest())).rejects.toThrow()

    expect(audit.aiCalls).toHaveLength(1)
    expect(audit.aiCalls[0]).toMatchObject({ status: 'error', output: null, sources: [] })
    expect(audit.aiCalls[0]?.error).toBeTruthy()
  })

  it('logs and rethrows when the model call fails', async () => {
    const audit = createInMemoryAuditSink()
    const runtime: AiRuntime = {
      audit,
      defaultModel: 'test/default-model',
      modelClient: {
        async generate() {
          throw new Error('gateway down')
        },
      },
    }

    await expect(runFeature(runtime, feature, makeRequest())).rejects.toThrow('gateway down')

    expect(audit.aiCalls[0]).toMatchObject({ status: 'error', error: 'Error: gateway down' })
  })

  it('takes no schema that changes the answer, since the answer is checked twice', () => {
    const changing = z.object({ answer: z.number().transform(String) })
    // @ts-expect-error: the second check would refuse what the first one returned.
    const refused: FeatureDefinition<{ answer: string }> = { ...feature, schema: changing }

    const once = changing.parse({ answer: 1 })
    expect(refused.schema.safeParse(once).success).toBe(false)
  })

  it('keeps the original error when the log sink throws before it returns a promise', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const runtime: AiRuntime = {
      defaultModel: 'test/default-model',
      modelClient: {
        async generate() {
          throw new Error('gateway down')
        },
      },
      audit: {
        ...createInMemoryAuditSink(),
        logAiCall() {
          throw new Error('log store down')
        },
      },
    }

    await expect(runFeature(runtime, feature, makeRequest())).rejects.toThrow('gateway down')
    expect(consoleError).toHaveBeenCalledOnce()
    consoleError.mockRestore()
  })

  it('reports, rather than hides, a failure to log a failed call', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const runtime: AiRuntime = {
      defaultModel: 'test/default-model',
      modelClient: {
        async generate() {
          throw new Error('gateway down')
        },
      },
      audit: {
        ...createInMemoryAuditSink(),
        async logAiCall() {
          throw new Error('log store down')
        },
      },
    }

    // The model error is what the caller sees; the logging failure is reported.
    await expect(runFeature(runtime, feature, makeRequest())).rejects.toThrow('gateway down')
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('Could not write the AI call log'),
      expect.objectContaining({ message: 'log store down' }),
    )
    consoleError.mockRestore()
  })

  describe('output cap and time limit', () => {
    it('passes the default limits to the model client', async () => {
      const { modelClient, runtime } = setup({ answer: 'hi' })

      await runFeature(runtime, feature, makeRequest())

      expect(modelClient.requests[0]).toMatchObject({ maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS })
      expect(modelClient.requests[0]?.signal.aborted).toBe(false)
    })

    it('lets each feature set its own limits', async () => {
      const { modelClient, runtime } = setup({ answer: 'hi' })

      await runFeature(runtime, { ...feature, maxOutputTokens: 256, timeoutMs: 5_000 }, makeRequest())

      expect(modelClient.requests[0]).toMatchObject({ maxOutputTokens: 256 })
    })

    it.each([
      ['maxOutputTokens', { maxOutputTokens: 0 }],
      ['maxOutputTokens', { maxOutputTokens: 1.5 }],
      ['timeoutMs', { timeoutMs: -1 }],
      ['timeoutMs', { timeoutMs: Number.NaN }],
    ])('refuses an invalid %s before calling the model', async (name, limits) => {
      const { modelClient, runtime } = setup({ answer: 'hi' })

      await expect(
        runFeature(runtime, { ...feature, ...limits }, makeRequest()),
      ).rejects.toThrow(new RegExp(`${name} for "demo" must be a positive integer`))
      expect(modelClient.requests).toHaveLength(0)
    })

    it('stops a call that runs out of time and logs it as failed', async () => {
      const audit = createInMemoryAuditSink()
      let sawAbort = false
      const runtime: AiRuntime = {
        audit,
        defaultModel: 'test/default-model',
        modelClient: {
          // A well-behaved client: it stops work when told to.
          generate: ({ signal }) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => {
                sawAbort = true
                reject(signal.reason)
              })
            }),
        },
      }

      await expect(
        runFeature(runtime, { ...feature, timeoutMs: 30 }, makeRequest()),
      ).rejects.toBeInstanceOf(AiTimeoutError)

      expect(sawAbort).toBe(true)
      expect(audit.aiCalls).toHaveLength(1)
      expect(audit.aiCalls[0]).toMatchObject({
        status: 'error',
        output: null,
        sources: [],
        error: 'AiTimeoutError: AI call for "demo" timed out after 30 ms',
      })
    })

    it('still times out when the client ignores the abort signal', async () => {
      const audit = createInMemoryAuditSink()
      const runtime: AiRuntime = {
        audit,
        defaultModel: 'test/default-model',
        // A badly behaved client: it never settles and never looks at the signal.
        modelClient: { generate: () => new Promise(() => {}) },
      }

      await expect(
        runFeature(runtime, { ...feature, timeoutMs: 30 }, makeRequest()),
      ).rejects.toBeInstanceOf(AiTimeoutError)

      expect(audit.aiCalls).toHaveLength(1)
      expect(audit.aiCalls[0]?.status).toBe('error')
      expect(audit.aiCalls[0]?.error).toContain('AiTimeoutError')
    })

    it('does not time out a call that finishes in time, and leaves no timer behind', async () => {
      vi.useFakeTimers()
      try {
        const { audit, runtime } = setup({ answer: 'hi' })

        await runFeature(runtime, { ...feature, timeoutMs: 1_000 }, makeRequest())

        expect(vi.getTimerCount()).toBe(0)
        expect(audit.aiCalls[0]?.status).toBe('ok')
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('in parallel', () => {
    it('writes exactly one log record per call, successes and failures alike', async () => {
      const audit = createInMemoryAuditSink()
      const runtime: AiRuntime = {
        audit,
        defaultModel: 'test/default-model',
        modelClient: {
          async generate({ content }) {
            const part = content[0]
            const n = part?.type === 'text' ? Number(part.text) : -1
            // Different delays, so the calls finish out of order.
            await new Promise((resolve) => setTimeout(resolve, (n * 7) % 25))
            if (n % 5 === 0) throw new Error(`model failed for ${n}`)
            return { output: { answer: `answer ${n}` }, usage: { inputTokens: 1, outputTokens: 1 } }
          },
        },
      }

      const outcomes = await Promise.allSettled(
        Array.from({ length: 25 }, (_, n) =>
          runFeature(runtime, feature, {
            ...makeRequest(),
            content: [{ type: 'text', text: String(n) }],
            input: { n },
          }),
        ),
      )

      expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(20)
      expect(outcomes.filter((o) => o.status === 'rejected')).toHaveLength(5)

      // One record per call: every call number appears exactly once.
      expect(audit.aiCalls).toHaveLength(25)
      const numbers = audit.aiCalls.map((r) => (r.input as { n: number }).n).sort((a, b) => a - b)
      expect(numbers).toEqual(Array.from({ length: 25 }, (_, n) => n))
      expect(new Set(audit.aiCalls.map((r) => r.id)).size).toBe(25)

      // Each record says what happened to its own call, not to a neighbour's.
      for (const record of audit.aiCalls) {
        const n = (record.input as { n: number }).n
        if (n % 5 === 0) {
          expect(record).toMatchObject({ status: 'error', error: `Error: model failed for ${n}` })
        } else {
          expect(record).toMatchObject({ status: 'ok', output: { answer: `answer ${n}` } })
        }
      }
    })
  })
  it('fails the call if the log cannot be written, so no output leaves unlogged', async () => {
    const { runtime } = setup({ answer: 'hi' })
    runtime.audit = {
      ...runtime.audit,
      async logAiCall() {
        throw new Error('log store down')
      },
    }

    await expect(runFeature(runtime, feature, makeRequest())).rejects.toThrow('log store down')
  })
})
