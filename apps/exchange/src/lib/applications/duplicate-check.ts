/**
 * Duplicate applicant check (NXGP-26).
 *
 * Pure functions: no database, no network, no clock. Given one applicant and the
 * earlier ones, it reports which earlier applications look like the same person,
 * so Ops can look at them instead of a second case being opened.
 *
 * It only reports. It never decides anything about an applicant: a person reviews
 * every flag (EXCHANGE.md, "people decide"), so nothing here rejects, blocks or
 * scores anyone.
 */

/** The fields the check compares. Any of them may be missing. */
export type ApplicantIdentity = {
  /** Id of the application (or user) these details belong to. */
  id: string
  email?: string | null
  /** GitHub login, "@login", or the profile link. */
  githubUsername?: string | null
  /** Opaque device fingerprint captured at sign-up. Compared as given. */
  deviceFingerprint?: string | null
}

export type DuplicateSignalKind = 'email' | 'github' | 'device'

export type DuplicateSignal = {
  kind: DuplicateSignalKind
  /** Plain-language reason for Ops. Never contains the matched value itself. */
  reason: string
}

export type DuplicateMatch = {
  /** Id of the earlier application that looks like the same person. */
  existingId: string
  signals: DuplicateSignal[]
}

export type DuplicateCheckResult = {
  /** True when at least one earlier application matches. */
  flagged: boolean
  /** Matches in the order the earlier applications were given. */
  matches: DuplicateMatch[]
}

const REASONS: Record<DuplicateSignalKind, string> = {
  email:
    'The email address matches (ignoring capital letters, "+" tags and, for Gmail, dots).',
  github: 'The GitHub profile matches.',
  device:
    'The device matches. Shared computers can cause this, so check before drawing conclusions.',
}

const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com'])

/** Zero-width spaces, soft hyphens, direction marks: they arrive with copy and paste. */
const INVISIBLE_CHARS = /\p{Cf}/gu

/** Unicode-normalised, without invisible characters or outer spaces, lower case. */
function clean(raw: string): string {
  return raw.normalize('NFKC').replace(INVISIBLE_CHARS, '').trim().toLowerCase()
}

/**
 * Puts an email address in a form where two spellings of the same mailbox are
 * equal: Unicode-normalised, invisible characters dropped, lower case, any "+tag"
 * removed, and for Gmail the dots in the name removed and googlemail.com treated as gmail.com. Returns null when it
 * is not a usable address, so a bad value can never match anything.
 *
 * Quoted names and internationalised domains are not handled; they return null
 * when they contain a second "@" or whitespace, and are otherwise compared as typed.
 */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = clean(raw)
  if (/\s/.test(value)) return null

  const at = value.indexOf('@')
  if (at <= 0 || at !== value.lastIndexOf('@')) return null

  let local = value.slice(0, at)
  let domain = value.slice(at + 1)
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) return null

  const plus = local.indexOf('+')
  if (plus !== -1) local = local.slice(0, plus)

  if (GMAIL_DOMAINS.has(domain)) {
    local = local.replaceAll('.', '')
    domain = 'gmail.com'
  }

  return local === '' ? null : `${local}@${domain}`
}

const GITHUB_PROFILE_URL = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#\s]+)\/?(?:[?#].*)?$/
const GITHUB_LOGIN = /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/

/**
 * Puts a GitHub login in a form where spellings of the same account are equal:
 * lower case, without a leading "@", and read out of a profile link. Returns null
 * when it is not a valid login (letters, digits and hyphens, 1 to 39 characters,
 * not starting or ending with a hyphen) or the link points at something other than
 * a profile, such as a repository.
 */
export function normalizeGithubUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let value = clean(raw)

  const fromLink = GITHUB_PROFILE_URL.exec(value)
  if (fromLink) value = fromLink[1] ?? ''
  else if (value.startsWith('@')) value = value.slice(1)

  return GITHUB_LOGIN.test(value) ? value : null
}

/**
 * What callers commonly send when they have no real fingerprint. Treated as "none",
 * otherwise every anonymous applicant would match every other one.
 */
const PLACEHOLDER_FINGERPRINTS = new Set([
  '[object object]',
  'false',
  'n/a',
  'na',
  'nan',
  'none',
  'null',
  'undefined',
  'unknown',
])

/** Only zeros and dashes, such as the all-zero UUID. */
const BLANK_ID = /^[0-]+$/

/**
 * A device fingerprint is opaque: trimmed and compared exactly. Empty values and
 * common placeholders such as "unknown" or "null" mean no fingerprint.
 */
export function normalizeDeviceFingerprint(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (value === '' || BLANK_ID.test(value)) return null
  if (PLACEHOLDER_FINGERPRINTS.has(value.toLowerCase())) return null
  return value
}

type Keys = Record<DuplicateSignalKind, string | null>

function keysOf(applicant: ApplicantIdentity): Keys {
  return {
    email: normalizeEmail(applicant.email),
    github: normalizeGithubUsername(applicant.githubUsername),
    device: normalizeDeviceFingerprint(applicant.deviceFingerprint),
  }
}

const KINDS: readonly DuplicateSignalKind[] = ['email', 'github', 'device']

/**
 * Finds earlier applications that look like the same person as `applicant`.
 *
 * - A field that is missing or unusable on either side never matches, so two
 *   applications that both left GitHub empty are not duplicates of each other.
 * - The applicant's own earlier record (same id) is skipped, so re-checking an
 *   application after an edit does not flag it against itself.
 * - If the same earlier id is listed more than once, its signals are merged into
 *   one match.
 * - Inputs are not modified.
 */
export function findDuplicateApplicants(
  applicant: ApplicantIdentity,
  existing: readonly ApplicantIdentity[],
): DuplicateCheckResult {
  const wanted = keysOf(applicant)
  const byId = new Map<string, DuplicateMatch>()

  for (const other of existing) {
    if (other.id === applicant.id) continue

    const theirs = keysOf(other)
    for (const kind of KINDS) {
      const mine = wanted[kind]
      if (mine === null || mine !== theirs[kind]) continue

      let match = byId.get(other.id)
      if (!match) {
        match = { existingId: other.id, signals: [] }
        byId.set(other.id, match)
      }
      if (!match.signals.some((signal) => signal.kind === kind)) {
        match.signals.push({ kind, reason: REASONS[kind] })
      }
    }
  }

  const matches = [...byId.values()]
  // Merged repeats can add signals out of order.
  for (const match of matches) {
    match.signals.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))
  }
  return { flagged: matches.length > 0, matches }
}
