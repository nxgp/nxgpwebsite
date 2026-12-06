import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createInMemoryAuditSink, type Actor } from './audit'
import { runFeature, type AiRuntime, type FeatureDefinition } from './run-feature'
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
