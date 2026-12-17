import { trace } from '@opentelemetry/api'
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace-base'
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerTracing } from './tracing'

// On its own because it starts and stops the process-wide tracer provider, which
// tracing.test.ts keeps running for all of its tests.

function register() {
  const exporter = new InMemorySpanExporter()
  const tracing = registerTracing(
    { langfuse: null },
    { spanProcessor: new SimpleSpanProcessor(exporter) },
  )
  return { exporter, tracing }
}
const emitSpan = () => trace.getTracer('test').startSpan('probe').end()

afterEach(() => trace.disable())

describe('registerTracing over the life of a process', () => {
  it('exports again when registered after a shutdown', async () => {
    const first = register()
    emitSpan()
    expect(first.exporter.getFinishedSpans()).toHaveLength(1)
    await first.tracing.shutdown()

    const second = register()
    emitSpan()

    expect(second.tracing.enabled).toBe(true)
    expect(second.exporter.getFinishedSpans()).toHaveLength(1)
    await second.tracing.shutdown()
  })

  it('does not stop a newer registration when an old handle is shut down again', async () => {
    const first = register()
    await first.tracing.shutdown()
    const second = register()

    await first.tracing.shutdown()
    emitSpan()

    expect(second.exporter.getFinishedSpans()).toHaveLength(1)
    expect(register().tracing).toBe(second.tracing)
    await second.tracing.shutdown()
  })

  it('can be registered again while an earlier shutdown is still sending', async () => {
    const first = register()
    const stopping = first.tracing.shutdown()

    const second = register()
    emitSpan()

    expect(second.tracing.enabled).toBe(true)
    expect(second.exporter.getFinishedSpans()).toHaveLength(1)
    await stopping
    await second.tracing.shutdown()
  })

  it('is shared by separate copies of this module, as Next.js bundles make', async () => {
    const { tracing } = register()
    vi.resetModules()
    const copy = await import('./tracing')
    expect(copy.registerTracing).not.toBe(registerTracing)

    const fromCopy = copy.registerTracing(
      { langfuse: null },
      { spanProcessor: new SimpleSpanProcessor(new InMemorySpanExporter()) },
    )

    expect(fromCopy).toBe(tracing)
    await tracing.shutdown()
  })

  it('reports a trace tool outage instead of failing the job that flushes', async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    const down: SpanProcessor = {
      onStart: () => {},
      onEnd: () => {},
      forceFlush: () => Promise.reject(new Error('401 from the trace tool')),
      shutdown: () => Promise.reject(new Error('401 from the trace tool')),
    }
    const tracing = registerTracing({ langfuse: null }, { spanProcessor: down })

    await expect(tracing.forceFlush()).resolves.toBeUndefined()
    await expect(tracing.shutdown()).resolves.toBeUndefined()

    expect(reported).toHaveBeenCalledTimes(2)
    expect(reported).toHaveBeenCalledWith(expect.stringContaining('401 from the trace tool'))
    reported.mockRestore()
    // The slot is free again even though the shutdown failed.
    const next = register()
    emitSpan()
    expect(next.exporter.getFinishedSpans()).toHaveLength(1)
    await next.tracing.shutdown()
  })

  it('says so, and is not enabled, when the app already has its own provider', async () => {
    const appExporter = new InMemorySpanExporter()
    new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(appExporter)] }).register()
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})

    const { tracing } = register()

    expect(tracing.enabled).toBe(false)
    expect(reported).toHaveBeenCalledWith(expect.stringContaining('createLangfuseSpanProcessor'))
    reported.mockRestore()
    // The app's own provider keeps working, also after our shutdown.
    await tracing.shutdown()
    emitSpan()
    expect(appExporter.getFinishedSpans()).toHaveLength(1)
  })
})
