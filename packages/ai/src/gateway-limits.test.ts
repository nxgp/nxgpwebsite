import { inspect } from 'node:util'
import { APICallError } from 'ai'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createInMemoryAuditSink, type InMemoryAuditSink } from './audit'
import { AiModelError, createGatewayModelClient } from './model'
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

describe('token usage through the gateway client', () => {
  it('logs the tokens of an answer the SDK rejected: they were spent', async () => {
    // The SDK throws before it returns a result, so the usage is only on the error.
    const runtime = runtimeWith(scriptedModel({ answer: 'hi', score: 99 }))

    await expect(runFeature(runtime, feature, request)).rejects.toThrow(/did not match schema/)

    const [call] = (runtime.audit as InMemoryAuditSink).aiCalls
    expect(call).toMatchObject({
      status: 'error',
      output: null,
      usage: { inputTokens: 120, outputTokens: 45 },
    })
  })
})

describe('answers cut short or refused', () => {
  it.each(['length', 'content-filter'] as const)(
    'logs the tokens of an empty answer that ended with "%s"',
    async (finishReason) => {
      const runtime = runtimeWith(scriptedModel(null, { text: '', finishReason }))

      await expect(runFeature(runtime, feature, request)).rejects.toThrow(finishReason)

      const [call] = (runtime.audit as InMemoryAuditSink).aiCalls
      expect(call).toMatchObject({
        status: 'error',
        usage: { inputTokens: 120, outputTokens: 45 },
      })
    },
  )
})

describe('errors that reach the caller', () => {
  // Whoever catches these may log them whole, and SDK errors carry the full
  // answer or the full request.
  const PERSONAL = 'jane.example@example.com'
  const everythingIn = (error: unknown) => inspect(error, { depth: null, showHidden: true })

  it.each([
    ['does not match the schema', { text: JSON.stringify({ answer: 1, email: PERSONAL }) }],
    ['is not JSON', { text: `Sorry, ${PERSONAL}` }],
  ])('leave out the answer when it %s', async (_, options) => {
    const error = await runFeature(runtimeWith(scriptedModel(null, options)), feature, request).catch(
      (caught: unknown) => caught,
    )

    expect(error).toBeInstanceOf(AiModelError)
    expect(everythingIn(error)).not.toContain(PERSONAL)
  })

  it('leave out the request when the provider refuses it, but keep the status code', async () => {
    const refuse = async () => {
      throw new APICallError({
        message: 'Bad request',
        url: 'https://gateway.invalid',
        requestBodyValues: { prompt: PERSONAL },
        responseBody: `echo ${PERSONAL}`,
        statusCode: 400,
        isRetryable: false,
      })
    }

    const error = await runFeature(
      runtimeWith(scriptedModel(null, { beforeAnswer: refuse })),
      feature,
      request,
    ).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ message: 'Bad request', statusCode: 400 })
    expect(everythingIn(error)).not.toContain(PERSONAL)
  })
})

describe('a provider that keeps failing', () => {
  it('reports the status code of the last attempt after the retries', async () => {
    const down = async () => {
      throw new APICallError({
        message: 'Overloaded',
        url: 'https://gateway.invalid',
        requestBodyValues: {},
        responseHeaders: { 'retry-after-ms': '1' },
        statusCode: 529,
        isRetryable: true,
      })
    }
    const model = scriptedModel(null, { beforeAnswer: down })

    await expect(runFeature(runtimeWith(model), feature, request)).rejects.toMatchObject({
      name: 'AiModelError',
      statusCode: 529,
    })
    expect(model.doGenerateCalls.length).toBeGreaterThan(1)
  })
})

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
