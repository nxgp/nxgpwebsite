import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInMemoryAuditSink, type AiCallRecord } from './audit'

const record: AiCallRecord = {
  id: 'aic_01TEST',
  feature: 'demo',
  promptId: 'demo',
  promptVersion: 'v1',
  model: 'test/model',
  actor: { type: 'system', id: 'job:demo' },
  status: 'ok',
  input: {},
  output: {},
  sources: [],
  usage: null,
  error: null,
  startedAt: new Date(0).toISOString(),
  durationMs: 1,
}
const entry = {
  actor: record.actor,
  action: 'demo.happened',
  subject: null,
  metadata: {},
}

afterEach(() => vi.unstubAllEnvs())

describe('in-memory audit sink', () => {
  it('keeps AI call records and audit entries outside production', async () => {
    vi.stubEnv('NODE_ENV', 'test')
    const sink = createInMemoryAuditSink()

    await sink.logAiCall(record)
    await sink.writeAudit(entry)

    expect(sink.aiCalls).toEqual([record])
    expect(sink.auditEntries).toHaveLength(1)
    expect(sink.auditEntries[0]).toMatchObject({ action: 'demo.happened' })
    expect(sink.auditEntries[0]?.id).toMatch(/^aud_/)
  })

  it('refuses to be created in production', () => {
    vi.stubEnv('NODE_ENV', 'production')

    expect(() => createInMemoryAuditSink()).toThrow(/cannot run in production/)
  })

  it('refuses to record anything once NODE_ENV is production, so nothing is dropped silently', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const sink = createInMemoryAuditSink()
    vi.stubEnv('NODE_ENV', 'production')

    await expect(sink.logAiCall(record)).rejects.toThrow(/cannot run in production/)
    await expect(sink.writeAudit(entry)).rejects.toThrow(/cannot run in production/)
    expect(sink.aiCalls).toHaveLength(0)
    expect(sink.auditEntries).toHaveLength(0)
  })
})
