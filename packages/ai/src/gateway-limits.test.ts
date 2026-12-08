import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createInMemoryAuditSink } from './audit'
import { createGatewayModelClient } from './model'
import { AiTimeoutError, runFeature, type AiRuntime, type FeatureDefinition } from './run-feature'
import { scriptedModel } from './test/fakes'

// The real AI SDK against a scripted model: checks the limits reach the SDK call,
// not just our own client interface.

const feature: FeatureDefinition<{ answer: string }> = {
  name: 'demo',
  prompt: { id: 'demo', version: 'v1', system: 'Answer.' },
  schema: z.object({ answer: z.string() }).strict(),
  traceContent: false,
}
const request = {
  actor: { type: 'system', id: 'job:demo' } as const,
  content: [{ type: 'text' as const, text: 'hello' }],
  input: {},
  cite: () => [],
}

function runtimeWith(model: ReturnType<typeof scriptedModel>): AiRuntime {
  return {
    audit: createInMemoryAuditSink(),
    defaultModel: 'test/default-model',
    modelClient: createGatewayModelClient({ apiKey: undefined, resolveModel: () => model }),
  }
}

describe('limits through the gateway client', () => {
  it('sends the output cap to the model', async () => {
    const model = scriptedModel({ answer: 'hi' })

    await runFeature(runtimeWith(model), { ...feature, maxOutputTokens: 321 }, request)

    expect(model.doGenerateCalls).toHaveLength(1)
    expect(model.doGenerateCalls[0]?.maxOutputTokens).toBe(321)
  })

  it('sends the default output cap when the feature sets none', async () => {
    const model = scriptedModel({ answer: 'hi' })

    await runFeature(runtimeWith(model), feature, request)

    expect(model.doGenerateCalls[0]?.maxOutputTokens).toBe(4096)
  })

  it('aborts a slow model call and logs it as a failed call', async () => {
    let modelWasAborted = false
    const slow = scriptedModel(
      { answer: 'too late' },
      {
        beforeAnswer: (abortSignal) =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(resolve, 5_000)
            abortSignal?.addEventListener('abort', () => {
              modelWasAborted = true
              clearTimeout(timer)
              reject(abortSignal.reason)
            })
          }),
      },
    )
    const runtime = runtimeWith(slow)
    const started = Date.now()

    await expect(
      runFeature(runtime, { ...feature, timeoutMs: 50 }, request),
    ).rejects.toBeInstanceOf(AiTimeoutError)

    expect(Date.now() - started).toBeLessThan(2_000)
    expect(modelWasAborted).toBe(true)
    const calls = (runtime.audit as ReturnType<typeof createInMemoryAuditSink>).aiCalls
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ status: 'error', output: null })
    expect(calls[0]?.error).toContain('AiTimeoutError')
  })
})
