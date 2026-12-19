import { inspect } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createInMemoryAuditSink } from './audit'
import { DEFAULT_MODEL } from './config'
import { parseResumeJob } from './features/resume-parse/parse-resume'
import { AiModelError, anthropicModelId, createAnthropicModelClient } from './model'
import { runFeature, type AiRuntime, type FeatureDefinition } from './run-feature'
import { createAiRuntime } from './runtime'
import { buildMinimalPdf, FAKE_PREFILL, fakeStorage } from './test/fakes'

// The real Anthropic provider, with only the network replaced, so these check the
// request that would really be sent.

const KEY = 'test-anthropic-key'
const PERSONAL = 'jane.example@example.com'
const feature: FeatureDefinition<{ answer: string }> = {
  name: 'demo',
  prompt: { id: 'demo', version: 'v1', system: 'Answer.' },
  schema: z.object({ answer: z.string() }).strict(),
  maxOutputTokens: 321,
  traceContent: false,
}
const request = {
  actor: { type: 'system', id: 'job:demo' } as const,
  content: [{ type: 'text' as const, text: PERSONAL }],
  input: {},
  cite: () => [],
}

function setup(body: unknown, status = 200) {
  const calls: { url: string; headers: Headers; body: Record<string, unknown> }[] = []
  const network: typeof fetch = async (url, init) => {
    calls.push({
      url: String(url),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)),
    })
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }
  const audit = createInMemoryAuditSink()
  const runtime: AiRuntime = {
    audit,
    defaultModel: DEFAULT_MODEL,
    modelClient: createAnthropicModelClient({ apiKey: KEY, fetch: network }),
  }
  return { audit, calls, runtime }
}

const answer = (text: string, stopReason = 'end_turn') => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-haiku-5-5',
  content: text === '' ? [] : [{ type: 'text', text }],
  stop_reason: stopReason,
  stop_sequence: null,
  usage: { input_tokens: 120, output_tokens: 45 },
})

afterEach(() => vi.unstubAllEnvs())

describe('calls straight to Anthropic', () => {
  it('sends the model, key, output cap and schema, and returns the checked answer', async () => {
    const { audit, calls, runtime } = setup(answer('{"answer":"hi"}'))

    const { output } = await runFeature(runtime, feature, request)

    expect(output).toEqual({ answer: 'hi' })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('https://api.anthropic.com/v1/messages')
    expect(calls[0]?.headers.get('x-api-key')).toBe(KEY)
    expect(calls[0]?.body).toMatchObject({
      model: 'claude-haiku-5-5',
      max_tokens: 321,
      output_config: { format: { type: 'json_schema' } },
    })
    // The log keeps the id both providers share.
    expect(audit.aiCalls[0]).toMatchObject({
      model: DEFAULT_MODEL,
      usage: { inputTokens: 120, outputTokens: 45 },
    })
  })

  it('sends a PDF résumé as a document, with a schema Anthropic is given in full', async () => {
    const { calls, runtime } = setup(answer(JSON.stringify(FAKE_PREFILL)))
    const storage = fakeStorage({
      'r.pdf': { bytes: buildMinimalPdf(), mediaType: 'application/pdf' },
    })

    const { prefill } = await parseResumeJob(
      { runtime, storage },
      { applicationId: 'app_1', resumePath: 'r.pdf', actor: request.actor },
    )

    expect(prefill).toEqual(FAKE_PREFILL)
    const sent = JSON.stringify(calls[0]?.body)
    expect(sent).toContain('"type":"document"')
    expect(sent).toContain('"media_type":"application/pdf"')
    expect(sent).toContain('"fullName"')
  })

  it('ignores ANTHROPIC_BASE_URL, so the key and the résumé only go to Anthropic', async () => {
    vi.stubEnv('ANTHROPIC_BASE_URL', 'https://elsewhere.invalid')
    const { calls, runtime } = setup(answer('{"answer":"hi"}'))

    await runFeature(runtime, feature, request)

    expect(calls[0]?.url).toBe('https://api.anthropic.com/v1/messages')
  })

  it('keeps the request, the key and the response out of an error, but not the status', async () => {
    const { runtime } = setup(
      {
        type: 'error',
        error: { type: 'authentication_error', message: 'invalid x-api-key' },
        echo: PERSONAL,
      },
      401,
    )

    const error = await runFeature(runtime, feature, request).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AiModelError)
    expect(error).toMatchObject({ statusCode: 401, message: 'invalid x-api-key' })
    const everything = inspect(error, { depth: null, showHidden: true })
    expect(everything).not.toContain(PERSONAL)
    expect(everything).not.toContain(KEY)
  })

  it.each([
    ['max_tokens', 'length'],
    ['refusal', 'content-filter'],
  ])('logs the tokens of an empty answer that stopped with %s', async (stopReason, reported) => {
    const { audit, runtime } = setup(answer('', stopReason))

    await expect(runFeature(runtime, feature, request)).rejects.toThrow(reported)

    expect(audit.aiCalls[0]).toMatchObject({
      status: 'error',
      usage: { inputTokens: 120, outputTokens: 45 },
    })
  })
})

describe('anthropicModelId', () => {
  it.each([
    ['anthropic/claude-haiku-5.5', 'claude-haiku-5-5'],
    ['anthropic/claude-sonnet-5.5', 'claude-sonnet-5-5'],
    ['anthropic/claude-sonnet-5', 'claude-sonnet-5'],
    ['claude-haiku-5-5', 'claude-haiku-5-5'],
  ])('reads %s as %s', (id, expected) => {
    expect(anthropicModelId(id)).toBe(expected)
  })

  it.each(['reflection/beam-contributor', 'openai/claude-x', 'anthropic/', 'anthropic/claude-x/y', ''])(
    'refuses %j and says how to use it',
    (id) => {
      expect(() => anthropicModelId(id)).toThrow(/AI_PROVIDER=gateway/)
    },
  )
})

describe('the AI_PROVIDER switch', () => {
  const build = (env: Record<string, string>) =>
    createAiRuntime({ audit: createInMemoryAuditSink(), env })

  it('needs only the key of the provider it names', () => {
    expect(() => build({ ANTHROPIC_API_KEY: 'a' })).not.toThrow()
    expect(() => build({ AI_PROVIDER: 'gateway', AI_GATEWAY_API_KEY: 'g' })).not.toThrow()
    expect(() => build({ AI_GATEWAY_API_KEY: 'g' })).toThrow(/ANTHROPIC_API_KEY is not set/)
    expect(() => build({ AI_PROVIDER: 'gateway', ANTHROPIC_API_KEY: 'a' })).toThrow(
      /AI_GATEWAY_API_KEY is not set/,
    )
  })

  it.each([
    ['anthropic', 'https://api.anthropic.com/', 'claude-haiku-5-5'],
    ['gateway', 'https://ai-gateway.vercel.sh/', 'anthropic/claude-haiku-5.5'],
  ])('sends calls to the %s service, with no code change', async (provider, host, model) => {
    const sent: string[] = []
    const network = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      sent.push(`${String(url)} ${JSON.stringify([...new Headers(init?.headers)])} ${String(init?.body)}`)
      return new Response('{}', { status: 400, headers: { 'content-type': 'application/json' } })
    })
    const runtime = build({ AI_PROVIDER: provider, ANTHROPIC_API_KEY: 'a', AI_GATEWAY_API_KEY: 'g' })

    await expect(runFeature(runtime, feature, request)).rejects.toThrow()
    network.mockRestore()

    expect(sent.length).toBeGreaterThan(0)
    for (const call of sent) expect(call.startsWith(host)).toBe(true)
    expect(sent.join()).toContain(model)
  })

  it('refuses a default model Anthropic does not have when the runtime is built', () => {
    expect(() =>
      build({ ANTHROPIC_API_KEY: 'a', AI_DEFAULT_MODEL: 'reflection/beam-contributor' }),
    ).toThrow(/not an Anthropic model/)
  })
})
