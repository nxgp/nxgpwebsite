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
