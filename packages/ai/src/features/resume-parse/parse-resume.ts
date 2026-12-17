import { createHash } from 'node:crypto'
import type { Actor, CitedSource } from '../../audit'
import type { ContentPart } from '../../model'
import { resumeParsePromptV2 } from '../../prompts/resume-parse/v2'
import { runFeature, type AiRuntime, type FeatureDefinition } from '../../run-feature'
import { resumePrefillSchema, type ResumePrefill, type ResumeSourceKind } from './schema'

/** Reads a résumé from the private Supabase Storage bucket. Tests use a fake. */
export interface ResumeStorage {
  download(path: string): Promise<{ bytes: Uint8Array; mediaType: string }>
}

export interface GithubProfile {
  username: string
  name: string | null
  bio: string | null
  location: string | null
  blog: string | null
  repos: { name: string; description: string | null; language: string | null }[]
}

/**
 * Reads a public GitHub profile. Optional: résumé parsing works without it, also when
 * it fails. The job waits for it, so an implementation needs its own time limit.
 */
export interface GithubReader {
  getProfile(username: string): Promise<GithubProfile | null>
}

export interface ParseResumeJob {
  applicationId: string
  /** Path of the uploaded résumé in the private bucket. */
  resumePath: string
  githubUsername?: string
  /** Who triggered the job: the applicant, or a named system job. */
  actor: Actor
}

export interface ParseResumeDeps {
  runtime: AiRuntime
  storage: ResumeStorage
  github?: GithubReader
}

export interface ParseResumeResult {
  prefill: ResumePrefill
  /** Id of the AI call log record, which is also on the trace. */
  callId: string
}

export const MAX_RESUME_BYTES = 5 * 1024 * 1024
const PDF = 'application/pdf'
const TEXT = 'text/plain'
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] // "%PDF-"
// The PDF spec puts "startxref" and "%%EOF" within the last 1024 bytes.
const PDF_TAIL_BYTES = 1024

export const resumeParseFeature: FeatureDefinition<ResumePrefill> = {
  name: 'resume-parse',
  prompt: resumeParsePromptV2,
  schema: resumePrefillSchema,
  // A résumé is personal data and its retention is not decided yet, so only
  // metadata (model, prompt version, tokens, call id) goes to the trace tool.
  // The AI call log references the résumé by path and SHA-256 instead of copying it.
  traceContent: false,
}

/**
 * Background-job style: takes ids and paths, returns a result, holds no request
 * state. It only PREFILLS application fields. It never screens, scores or
 * rejects anyone, and it does not write to the application: the caller shows the
 * prefill to the applicant, who confirms or edits it.
 */
export async function parseResumeJob(
  deps: ParseResumeDeps,
  job: ParseResumeJob,
): Promise<ParseResumeResult> {
  const resume = readResume(await deps.storage.download(job.resumePath))

  const content: ContentPart[] = [
    { type: 'text', text: 'Résumé (source: resume_upload):' },
    resume.mediaType === PDF
      ? { type: 'file', data: resume.bytes, mediaType: PDF }
      : { type: 'text', text: fence('resume', resume.text) },
  ]

  let github: GithubProfile | null = null
  if (job.githubUsername && deps.github) {
    github = await readGithub(deps.github, job.githubUsername, job.applicationId)
    if (github) {
      content.push({
        type: 'text',
        text: `GitHub profile (source: github):\n${fence('github', JSON.stringify(github))}`,
      })
    }
  }

  const { output, callId } = await runFeature(deps.runtime, resumeParseFeature, {
    actor: job.actor,
    content,
    input: {
      applicationId: job.applicationId,
      // The file is referenced, not copied. The hash shows which version was read,
      // since the file at that path can be replaced later.
      resume: {
        path: job.resumePath,
        mediaType: resume.mediaType,
        bytes: resume.bytes.byteLength,
        sha256: createHash('sha256').update(resume.bytes).digest('hex'),
      },
      // Public data that can change, so keep exactly what the model saw.
      github,
    },
    cite: (prefill) => citeSources(prefill, job.resumePath, github),
  })

  await deps.runtime.audit.writeAudit({
    actor: job.actor,
    action: 'ai.resume_parse.prefill_suggested',
    subject: { type: 'application', id: job.applicationId },
    metadata: { aiCallId: callId, promptVersion: resumeParseFeature.prompt.version },
  })

  return { prefill: output, callId }
}

/** GitHub only adds to the résumé, so an outage or rate limit there does not fail the job. */
async function readGithub(
  reader: GithubReader,
  username: string,
  applicationId: string,
): Promise<GithubProfile | null> {
  try {
    return await reader.getProfile(username)
  } catch (error) {
    // Only the message: an HTTP client's error can carry the request and its token.
    const message = error instanceof Error ? error.message : String(error)
    console.error(`Parsing the résumé of ${applicationId} without GitHub, which failed: ${message}`)
    return null
  }
}

type Resume =
  | { mediaType: typeof PDF; bytes: Uint8Array }
  | { mediaType: typeof TEXT; bytes: Uint8Array; text: string }

/** Checks type, size and content before anything is sent to a model. */
function readResume(file: { bytes: Uint8Array; mediaType: string }): Resume {
  // Storage often reports "text/plain;charset=UTF-8".
  const mediaType = file.mediaType.split(';')[0]?.trim().toLowerCase()
  if (mediaType !== PDF && mediaType !== TEXT) {
    throw new Error(`Unsupported résumé type "${file.mediaType}". Upload a PDF or plain text file.`)
  }
  if (file.bytes.byteLength === 0) throw new Error('The résumé file is empty.')
  if (file.bytes.byteLength > MAX_RESUME_BYTES) {
    throw new Error(`The résumé file is larger than ${MAX_RESUME_BYTES / (1024 * 1024)} MB.`)
  }

  if (mediaType === PDF) {
    if (!PDF_MAGIC.every((byte, i) => file.bytes[i] === byte)) {
      throw new Error('The résumé file is labelled PDF but is not a PDF.')
    }
    // A PDF that is cut off or damaged has no cross-reference pointer and end marker.
    const tail = new TextDecoder('latin1').decode(file.bytes.slice(-PDF_TAIL_BYTES))
    const startxref = tail.lastIndexOf('startxref')
    if (startxref === -1 || tail.indexOf('%%EOF', startxref) === -1) {
      throw new Error(
        'The résumé PDF looks cut off or damaged (no startxref and %%EOF at the end). Upload it again.',
      )
    }
    return { mediaType, bytes: file.bytes }
  }
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes)
  } catch {
    throw new Error('The résumé file is labelled plain text but is not valid UTF-8 text.')
  }
  // Given nothing to read, a model may make a person up.
  if (!/[\p{L}\p{N}]/u.test(text)) throw new Error('The résumé file has no text in it.')
  return { mediaType, bytes: file.bytes, text }
}

/**
 * Wraps untrusted material in a tag the model is told to treat as data. A closing
 * tag inside the material is defused so it cannot end the block early, whatever
 * follows the name: "</resume>", "</ resume x>" and "</resume" alike.
 */
function fence(tag: 'resume' | 'github', material: string): string {
  const safe = material.replace(/<(\s*\/\s*(?:resume|github))/gi, '<\\$1')
  return `<${tag}>\n${safe}\n</${tag}>`
}

/** Every source the model names must be one we actually gave it. */
function citeSources(
  prefill: ResumePrefill,
  resumePath: string,
  github: GithubProfile | null,
): CitedSource[] {
  const used = new Set<ResumeSourceKind>()
  const add = (field: { source: ResumeSourceKind } | null) => field && used.add(field.source)
  add(prefill.fullName)
  add(prefill.email)
  add(prefill.phone)
  add(prefill.location)
  add(prefill.headline)
  add(prefill.githubUrl)
  for (const item of [...prefill.skills, ...prefill.experience, ...prefill.education]) {
    used.add(item.source)
  }

  if (used.has('github') && !github) {
    throw new Error('The model cited GitHub, but no GitHub profile was provided.')
  }
  // LinkedIn import comes in NXGP-26 (2.1). Until something supplies LinkedIn
  // material, a LinkedIn citation cannot be backed by a record.
  if (used.has('linkedin')) {
    throw new Error('The model cited LinkedIn, but no LinkedIn profile was provided.')
  }
  const sources: CitedSource[] = []
  if (used.has('resume_upload')) sources.push({ kind: 'resume_upload', ref: resumePath })
  if (github && used.has('github')) sources.push({ kind: 'github', ref: github.username })
  return sources
}
