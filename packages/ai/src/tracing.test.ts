import { trace } from '@opentelemetry/api'
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  type ReadableSpan,
} from '@opentelemetry/sdk-trace-base'
import { MockLanguageModelV4 } from 'ai/test'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createInMemoryAuditSink } from './audit'
import { parseResumeJob } from './features/resume-parse/parse-resume'
import { createGatewayModelClient } from './model'
import { runFeature, type AiRuntime } from './run-feature'
import { FAKE_PREFILL, fakeStorage, textFile } from './test/fakes'
import {
  createLangfuseSpanProcessor,
  registerTracing,
  traceAttributes,
  type Tracing,
} from './tracing'

// These tests run the real AI SDK and the real OpenTelemetry integration against
// a scripted model. Langfuse itself is mocked out: spans are captured in memory,
// which is what the Langfuse span processor would receive.

const exporter = new InMemorySpanExporter()
let tracing: Tracing

function scriptedModel(answer: unknown) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: 'text', text: JSON.stringify(answer) }],
      finishReason: { unified: 'stop', raw: undefined },
      usage: {
        inputTokens: { total: 120, noCache: 120, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 45, text: 45, reasoning: undefined },
      },
      warnings: [],
    }),
  })
}

function runtimeFor(answer: unknown): AiRuntime {
  return {
    audit: createInMemoryAuditSink(),
    defaultModel: 'test/default-model',
    modelClient: createGatewayModelClient({
      apiKey: undefined,
      resolveModel: () => scriptedModel(answer),
    }),
  }
}

const attributesOf = (spans: ReadableSpan[]) => spans.map((span) => span.attributes)

beforeAll(() => {
  tracing = registerTracing({ langfuse: null }, { spanProcessor: new SimpleSpanProcessor(exporter) })
})
beforeEach(() => exporter.reset())
afterAll(async () => {
  await tracing.shutdown()
  trace.disable()
})

describe('résumé parsing through the gateway client', () => {
  it('emits AI spans labelled with feature, prompt version and call id', async () => {
    const runtime = runtimeFor(FAKE_PREFILL)
    const storage = fakeStorage({ 'resumes/a.txt': textFile() })

    const { callId, prefill } = await parseResumeJob(
      { runtime, storage },
      {
        applicationId: 'app_01TEST',
        resumePath: 'resumes/a.txt',
        actor: { type: 'user', id: 'usr_01TEST' },
      },
    )
    await tracing.forceFlush()

    expect(prefill).toEqual(FAKE_PREFILL)
    const spans = exporter.getFinishedSpans()
    expect(spans.length).toBeGreaterThan(0)

    const attributes = attributesOf(spans)
    expect(attributes).toContainEqual(
      expect.objectContaining({
        'langfuse.trace.name': 'resume-parse',
        'langfuse.trace.metadata.feature': 'resume-parse',
        'langfuse.trace.metadata.promptVersion': 'v1',
        'langfuse.trace.metadata.aiCallId': callId,
        'user.id': 'usr_01TEST',
      }),
    )
    // OpenTelemetry GenAI conventions: model call with token usage.
    expect(attributes).toContainEqual(
      expect.objectContaining({
        'gen_ai.usage.input_tokens': 120,
        'gen_ai.usage.output_tokens': 45,
      }),
    )
  })

  it('leaves the résumé and the parsed fields out of the trace', async () => {
    const runtime = runtimeFor(FAKE_PREFILL)
    const storage = fakeStorage({ 'resumes/a.txt': textFile() })

    await parseResumeJob(
      { runtime, storage },
      {
        applicationId: 'app_01TEST',
        resumePath: 'resumes/a.txt',
        actor: { type: 'system', id: 'job:resume-parse' },
      },
    )
    await tracing.forceFlush()

    const everything = JSON.stringify(attributesOf(exporter.getFinishedSpans()))
    expect(everything).not.toContain('jane.example@example.com')
    expect(everything).not.toContain('Acme Widgets')
  })
})

describe('résumé parsing that fails', () => {
  it('still keeps the résumé and the model answer out of the trace', async () => {
    // The scripted model answers with a score, which the strict schema rejects.
    const runtime = runtimeFor({ ...FAKE_PREFILL, score: 99 })
    const storage = fakeStorage({ 'resumes/a.txt': textFile() })

    await expect(
      parseResumeJob(
        { runtime, storage },
        {
          applicationId: 'app_01TEST',
          resumePath: 'resumes/a.txt',
          actor: { type: 'system', id: 'job:resume-parse' },
        },
      ),
    ).rejects.toThrow()
    await tracing.forceFlush()

    const spans = exporter.getFinishedSpans()
    expect(spans.length).toBeGreaterThan(0)
    const everything = JSON.stringify(
      spans.map((span) => [span.attributes, span.events, span.status]),
    )
    expect(everything).not.toContain('jane.example@example.com')
    expect(everything).not.toContain('Acme Widgets')
  })
})

describe('trace content switch', () => {
  it('includes prompt and response text only when the feature asks for it', async () => {
    const feature = {
      name: 'demo',
      prompt: { id: 'demo', version: 'v1', system: 'Answer.' },
      schema: z.object({ answer: z.string() }).strict(),
    }
    const request = {
      actor: { type: 'system', id: 'job:demo' } as const,
      content: [{ type: 'text' as const, text: 'distinctive-question-text' }],
      input: {},
      cite: () => [],
    }
    const runtime = runtimeFor({ answer: 'distinctive-answer-text' })

    await runFeature(runtime, { ...feature, traceContent: true }, request)
    await tracing.forceFlush()
    const withContent = JSON.stringify(attributesOf(exporter.getFinishedSpans()))
    expect(withContent).toContain('distinctive-question-text')
    expect(withContent).toContain('distinctive-answer-text')

    exporter.reset()
    await runFeature(runtime, { ...feature, traceContent: false }, request)
    await tracing.forceFlush()
    const withoutContent = JSON.stringify(attributesOf(exporter.getFinishedSpans()))
    expect(withoutContent).not.toContain('distinctive-question-text')
    expect(withoutContent).not.toContain('distinctive-answer-text')
  })
})

describe('tracing setup', () => {
  it('names the trace and attaches searchable metadata, as plain span attributes', () => {
    expect(
      traceAttributes({ functionId: 'demo', metadata: { aiCallId: 'aic_1' }, userId: 'usr_1' }),
    ).toEqual({
      'langfuse.trace.name': 'demo',
      'langfuse.trace.metadata.aiCallId': 'aic_1',
      'user.id': 'usr_1',
    })
  })

  it('builds the Langfuse span processor from config without calling out', async () => {
    const processor = createLangfuseSpanProcessor({
      publicKey: 'pk-test',
      secretKey: 'sk-test',
      baseUrl: 'https://langfuse.invalid',
    })
    await expect(processor.shutdown()).resolves.toBeUndefined()
  })

  it('returns the existing registration when called a second time', () => {
    const again = registerTracing({ langfuse: null }, { spanProcessor: new SimpleSpanProcessor(exporter) })
    expect(again).toBe(tracing)
  })

  it('is a no-op when Langfuse is not configured', async () => {
    const off = registerTracing({ langfuse: null })
    expect(off.enabled).toBe(false)
    await expect(off.forceFlush()).resolves.toBeUndefined()
    await expect(off.shutdown()).resolves.toBeUndefined()
  })
})

describe('gateway client', () => {
  it('refuses to start without a gateway key', () => {
    expect(() => createGatewayModelClient({ apiKey: undefined })).toThrow(/AI_GATEWAY_API_KEY/)
  })
})
