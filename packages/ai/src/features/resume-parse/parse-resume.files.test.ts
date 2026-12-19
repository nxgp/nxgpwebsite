import { describe, expect, it } from 'vitest'
import { createInMemoryAuditSink, type Actor } from '../../audit'
import type { AiRuntime } from '../../run-feature'
import { buildMinimalPdf, FAKE_PREFILL, fakeModelClient, fakeStorage } from '../../test/fakes'
import { MAX_RESUME_BYTES, parseResumeJob } from './parse-resume'

// File handling: a real PDF, corrupt PDFs, and the exact size limit. All data is
// invented and nothing leaves the process.

const actor: Actor = { type: 'system', id: 'job:resume-parse' }
const job = { applicationId: 'app_01TEST', resumePath: 'resumes/app_01TEST', actor }

function setup(file: { bytes: Uint8Array; mediaType: string }) {
  const audit = createInMemoryAuditSink()
  const modelClient = fakeModelClient(FAKE_PREFILL)
  const runtime: AiRuntime = { modelClient, audit, defaultModel: 'test/default-model' }
  const storage = fakeStorage({ [job.resumePath]: file })
  return { audit, modelClient, deps: { runtime, storage } }
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

describe('the test PDF generator', () => {
  // Backs the claim that the PDF below is a real, well-formed file and not just a
  // header: every cross-reference entry must point at the object it names.
  it('builds a well-formed PDF with a correct cross-reference table', () => {
    const pdf = buildMinimalPdf()
    const text = decode(pdf)

    expect(text.startsWith('%PDF-1.4\n')).toBe(true)
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)

    const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)?.[1])
    expect(text.slice(startxref, startxref + 4)).toBe('xref')

    const entries = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)]
    expect(entries).toHaveLength(5)
    entries.forEach((match, index) => {
      const offset = Number(match[1])
      expect(text.slice(offset).startsWith(`${index + 1} 0 obj\n`)).toBe(true)
    })
  })
})

describe('a real PDF résumé', () => {
  it('is accepted and sent to the model byte for byte', async () => {
    const pdf = buildMinimalPdf('Jane Example, Senior Software Engineer')
    const { audit, modelClient, deps } = setup({ bytes: pdf, mediaType: 'application/pdf' })

    const result = await parseResumeJob(deps, job)

    expect(result.prefill).toEqual(FAKE_PREFILL)
    expect(modelClient.requests).toHaveLength(1)
    const file = modelClient.requests[0]?.content.find((part) => part.type === 'file')
    expect(file).toEqual({ type: 'file', data: pdf, mediaType: 'application/pdf' })
    expect(audit.aiCalls[0]).toMatchObject({ status: 'ok' })
    expect(audit.aiCalls[0]?.input).toMatchObject({
      resume: { mediaType: 'application/pdf', bytes: pdf.byteLength },
    })
  })
})

describe('a corrupt PDF résumé', () => {
  const enc = (text: string) => new TextEncoder().encode(text)
  const whole = buildMinimalPdf()

  it.each([
    ['random bytes', new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06])],
    ['a text file renamed to PDF', enc('Jane Example, not a PDF')],
    ['an almost-header', enc('%PDX-1.4\n')],
    ['a header with the wrong version prefix', enc('%PDF1.4 no dash')],
  ])('is refused without calling the model: %s', async (_name, bytes) => {
    const { modelClient, deps } = setup({ bytes, mediaType: 'application/pdf' })

    await expect(parseResumeJob(deps, job)).rejects.toThrow(/not a PDF|empty/)

    expect(modelClient.requests).toHaveLength(0)
  })

  it.each([
    ['a real PDF cut off halfway', whole.slice(0, Math.floor(whole.byteLength / 2))],
    ['a real PDF missing its last 20 bytes', whole.slice(0, whole.byteLength - 20)],
    ['a bare "%PDF-" header and nothing else', enc('%PDF-')],
    ['a PDF with startxref but no %%EOF', enc('%PDF-1.4\nbody\nstartxref\n123\n')],
    ['a PDF with %%EOF but no startxref', enc('%PDF-1.4\nbody\n%%EOF\n')],
    ['a PDF whose %%EOF comes before startxref', enc('%PDF-1.4\n%%EOF\nstartxref\n123\n')],
    [
      'a PDF whose end markers are buried under more than 1024 bytes of junk',
      new Uint8Array([...whole, ...enc('x'.repeat(2000))]),
    ],
  ])('is refused when the file is %s, without calling the model', async (_name, bytes) => {
    const { audit, modelClient, deps } = setup({ bytes, mediaType: 'application/pdf' })

    await expect(parseResumeJob(deps, job)).rejects.toThrow(/cut off or damaged/)

    expect(modelClient.requests).toHaveLength(0)
    expect(audit.aiCalls).toHaveLength(0)
  })

  it.each([
    ['a PDF followed by trailing newlines', new Uint8Array([...whole, ...enc('\n\n\r\n')])],
    ['a PDF followed by a little trailing junk', new Uint8Array([...whole, ...enc('x'.repeat(500))])],
  ])('still accepts %s', async (_name, bytes) => {
    const { modelClient, deps } = setup({ bytes, mediaType: 'application/pdf' })

    await parseResumeJob(deps, job)

    expect(modelClient.requests).toHaveLength(1)
  })
})

describe('the size limit', () => {
  const textOfSize = (size: number) => new TextEncoder().encode('a'.repeat(size))
  // A PDF of an exact size: valid header and end markers, padding in between.
  const pdfOfSize = (size: number) => {
    const head = new TextEncoder().encode('%PDF-1.4\n')
    const tail = new TextEncoder().encode('\nstartxref\n0\n%%EOF\n')
    const bytes = new Uint8Array(size).fill(0x20)
    bytes.set(head)
    bytes.set(tail, size - tail.byteLength)
    return bytes
  }

  it('accepts a text résumé of exactly the limit', async () => {
    const { modelClient, deps } = setup({ bytes: textOfSize(MAX_RESUME_BYTES), mediaType: 'text/plain' })

    await parseResumeJob(deps, job)

    expect(modelClient.requests).toHaveLength(1)
  })

  it('refuses a text résumé one byte over the limit', async () => {
    const { audit, modelClient, deps } = setup({
      bytes: textOfSize(MAX_RESUME_BYTES + 1),
      mediaType: 'text/plain',
    })

    await expect(parseResumeJob(deps, job)).rejects.toThrow(/larger than 5 MB/)

    expect(modelClient.requests).toHaveLength(0)
    expect(audit.aiCalls).toHaveLength(0)
  })

  it('accepts a PDF of exactly the limit', async () => {
    const { modelClient, deps } = setup({
      bytes: pdfOfSize(MAX_RESUME_BYTES),
      mediaType: 'application/pdf',
    })

    await parseResumeJob(deps, job)

    expect(modelClient.requests).toHaveLength(1)
  })

  it('refuses a PDF one byte over the limit', async () => {
    const { modelClient, deps } = setup({
      bytes: pdfOfSize(MAX_RESUME_BYTES + 1),
      mediaType: 'application/pdf',
    })

    await expect(parseResumeJob(deps, job)).rejects.toThrow(/larger than 5 MB/)

    expect(modelClient.requests).toHaveLength(0)
  })
})
describe('parallel résumé jobs', () => {
  it('writes one AI call record and one audit entry per job', async () => {
    const audit = createInMemoryAuditSink()
    const runtime: AiRuntime = {
      audit,
      defaultModel: 'test/default-model',
      modelClient: fakeModelClient(FAKE_PREFILL),
    }
    const files = Object.fromEntries(
      Array.from({ length: 10 }, (_, n) => [
        `resumes/${n}`,
        { bytes: buildMinimalPdf(`Jane Example ${n}`), mediaType: 'application/pdf' },
      ]),
    )
    const storage = fakeStorage(files)

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, n) =>
        parseResumeJob(
          { runtime, storage },
          { applicationId: `app_${n}`, resumePath: `resumes/${n}`, actor },
        ),
      ),
    )

    expect(new Set(results.map((r) => r.callId)).size).toBe(10)
    expect(audit.aiCalls).toHaveLength(10)
    expect(audit.auditEntries).toHaveLength(10)
    // Each job's audit entry points at its own call record and application.
    for (const [n, result] of results.entries()) {
      expect(audit.auditEntries.filter((e) => e.subject?.id === `app_${n}`)).toHaveLength(1)
      expect(audit.auditEntries.find((e) => e.subject?.id === `app_${n}`)?.metadata).toMatchObject({
        aiCallId: result.callId,
      })
    }
  })
})
