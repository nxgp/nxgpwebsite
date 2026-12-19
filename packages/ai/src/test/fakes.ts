import { MockLanguageModelV4 } from 'ai/test'
import type { ModelClient, ModelRequest } from '../model'
import type {
  GithubReader,
  ResumeStorage,
} from '../features/resume-parse/parse-resume'
import type { ResumePrefill } from '../features/resume-parse/schema'

// All data below is invented. Never put a real person's details in tests.

export const FAKE_RESUME_TEXT = `Jane Example
jane.example@example.com | +1 555 0100 | Springfield
Senior Software Engineer, Acme Widgets (2021-03 to present)
- Built the order service in TypeScript and Postgres.
BSc Computer Science, Example University
Skills: TypeScript, Postgres, React`

export const FAKE_PREFILL: ResumePrefill = {
  fullName: { value: 'Jane Example', source: 'resume_upload' },
  email: { value: 'jane.example@example.com', source: 'resume_upload' },
  phone: { value: '+1 555 0100', source: 'resume_upload' },
  location: { value: 'Springfield', source: 'resume_upload' },
  headline: { value: 'Senior Software Engineer', source: 'resume_upload' },
  githubUrl: null,
  skills: [
    { name: 'TypeScript', source: 'resume_upload' },
    { name: 'Postgres', source: 'resume_upload' },
  ],
  experience: [
    {
      company: 'Acme Widgets',
      title: 'Senior Software Engineer',
      startDate: '2021-03',
      endDate: null,
      summary: 'Built the order service in TypeScript and Postgres.',
      source: 'resume_upload',
    },
  ],
  education: [
    { institution: 'Example University', credential: 'BSc Computer Science', source: 'resume_upload' },
  ],
}

export function fakeStorage(
  files: Record<string, { bytes: Uint8Array; mediaType: string }>,
): ResumeStorage {
  return {
    async download(path) {
      const file = files[path]
      if (!file) throw new Error(`No such file: ${path}`)
      return file
    },
  }
}

export function textFile(text: string = FAKE_RESUME_TEXT) {
  return { bytes: new TextEncoder().encode(text), mediaType: 'text/plain' }
}

export const fakeGithub: GithubReader = {
  async getProfile(username) {
    return {
      username,
      name: 'Jane Example',
      bio: 'Backend developer',
      location: 'Springfield',
      blog: null,
      repos: [{ name: 'order-service', description: 'Demo order service', language: 'TypeScript' }],
    }
  },
}

/** A ModelClient that returns a fixed answer and remembers what it was asked. */
export function fakeModelClient(output: unknown): ModelClient & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = []
  return {
    requests,
    async generate(request) {
      requests.push(request)
      return { output, usage: { inputTokens: 100, outputTokens: 50 } }
    },
  }
}

/**
 * A real, minimal one-page PDF (catalog, page tree, page, content stream, font,
 * and a cross-reference table with correct byte offsets), built in memory.
 * Only ASCII is used, so string length equals byte length.
 */
export function buildMinimalPdf(text: string = 'Jane Example'): Uint8Array<ArrayBuffer> {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xrefOffset = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}

/** A real AI SDK language model that answers with `answer` as JSON. */
export function scriptedModel(
  answer: unknown,
  options: {
    beforeAnswer?: (abortSignal: AbortSignal | undefined) => Promise<void>
    /** Raw answer text, in place of `answer` as JSON. */
    text?: string
    finishReason?: 'stop' | 'length' | 'content-filter'
  } = {},
) {
  return new MockLanguageModelV4({
    doGenerate: async (callOptions) => {
      await options.beforeAnswer?.(callOptions.abortSignal)
      return {
        content: [{ type: 'text', text: options.text ?? JSON.stringify(answer) }],
        finishReason: { unified: options.finishReason ?? 'stop', raw: undefined },
        usage: {
          inputTokens: { total: 120, noCache: 120, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 45, text: 45, reasoning: undefined },
        },
        warnings: [],
      }
    },
  })
}
