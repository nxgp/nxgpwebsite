/**
 * Matching and shortlist rules for NXGP staff (NXGP-43, spec §09 Compare, §12 Scout and
 * §19 Time to shortlist).
 *
 * Pure functions: no database, no network, no clock (the caller passes `now`, from the
 * server's clock and never from the request). Every time is an ISO 8601 string with a time
 * zone, as supabase-js returns it. A day, such as when a developer is free from, is a
 * `YYYY-MM-DD` date.
 *
 * What it decides:
 * - the Ops brief queue: who each brief is assigned to, its status, and the time left on the
 *   shortlist promise (`briefQueue`, `assignBrief`), and the median time to a shortlist
 *   (`medianTimeToShortlist`);
 * - which developers Scout suggests for a brief, in what order, and the reasons and gaps for
 *   each (`rankCandidates`, `matchReasons`). The caller passes each developer's pgvector
 *   similarity to the brief; the rules add the filters and the brief's requirements to it.
 *   Every reason cites evidence or a field that is on the developer's profile, and Scout
 *   suggests nobody it has no such reason for;
 * - the shortlist staff build from Scout's list: add, remove and reorder
 *   (`addToShortlist`, `removeFromShortlist`, `moveInShortlist`), and each "why they fit"
 *   note, which Scout drafts and a staff member edits or checks (`draftNote`, `editNote`,
 *   `approveNote`);
 * - sending the shortlist to the client, which only a named staff member can do, once every
 *   note is checked. It records the time from the brief to the shortlist (`sendShortlist`);
 * - the side-by-side compare view of shortlisted developers (`compareProfiles`).
 *
 * Scout suggests and drafts; people decide (EXCHANGE.md). Nothing here lets Scout or another
 * automated process add a person to a shortlist, check a note or send anything to a client.
 * Being left out of Scout's suggestions is not a decision about a person: it is recorded
 * nowhere, and staff see why in the counts.
 *
 * The figures that set the bars (the promise, the shortlist size, how many suggestions and how
 * much each part of the ranking weighs) are settings the caller passes. Data that does not read
 * fails closed: a profile that does not read is left out and counted, never ranked as if its
 * missing parts were fine, and a note can only cite what the profile holds when it is checked
 * and again when it is sent.
 *
 * These checks are not the only guard: the database has to enforce the same rules (spec §13),
 * and the shortlist has to be read and saved under one lock, so two staff members don't send
 * it twice or past its limit. The ranking a staff member adds from has to be the one shown to
 * them for this brief.
 */
import { isId, type OrganizationId, type UserId } from '../../server/ids'
import { findContactDetails } from '../profiles/pre-checks'

export const TIERS = ['verified', 'certified', 'core'] as const
export type Tier = (typeof TIERS)[number]

/** The tiers Scout suggests. Verified developers are not listed (spec §06). */
export const MATCHABLE_TIERS = ['certified', 'core'] as const satisfies readonly Tier[]

/**
 * A brief in the Ops queue: `new` until a staff member takes it, `shortlisting` while they
 * build the shortlist, `sent` once the client has it.
 */
export const BRIEF_STATUSES = ['new', 'shortlisting', 'sent'] as const
export type BriefStatus = (typeof BRIEF_STATUSES)[number]

/** What a profile holds as evidence: a test or badge, past work, or a client review. */
export const EVIDENCE_KINDS = ['credential', 'work', 'review'] as const
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number]

/** The fields of a profile that a reason or a note can cite, besides its evidence. */
export const PROFILE_FIELDS = ['tier', 'rate', 'availability', 'workingHours'] as const
export type ProfileField = (typeof PROFILE_FIELDS)[number]

/** The most profiles side by side in the compare view (spec §09). */
export const MAX_COMPARE = 4
export const MAX_NOTE_LENGTH = 1000
/** Must-have and nice-to-have skills together. */
export const MAX_SKILLS = 30
/** The id Scout acts under when it drafts a note. */
export const SCOUT = 'scout'

const MAX_CITES = 10
const MAX_EVIDENCE = 200
const MAX_LABEL_LENGTH = 120
const MAX_HOURS_PER_WEEK = 80
const MAX_CENTS = 2_147_483_647
const MINUTES_PER_DAY = 24 * 60
const HOUR_MS = 60 * 60 * 1000
/** How far apart two server clocks may be before a time counts as in the future. */
const CLOCK_DRIFT_MS = 5 * 60 * 1000

export type Problem = { field: string; message: string }
export type RuleResult<T> = { ok: true; value: T } | { ok: false; problems: Problem[] }

// --- Settings -----------------------------------------------------------------------------

/** How much each part counts in the ranking. Only the ratios matter. */
export type RankWeights = {
  /** The pgvector similarity of the profile to the brief. */
  similarity: number
  /** The share of nice-to-have skills the profile has evidence for. */
  niceToHave: number
  /** The share of the client's working hours the developer overlaps. */
  overlap: number
  /** Free in time, and for enough hours a week. */
  availability: number
}

export type MatchingSettings = {
  /** The hours from a brief to its shortlist that NXGP promises clients (spec §03). */
  promiseHours: number
  /** The fewest and most people on a shortlist that is sent. */
  minShortlist: number
  maxShortlist: number
  /** The most suggestions Scout shows for a brief. */
  maxSuggestions: number
  weights: RankWeights
}

const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max

/** The settings, which the caller passes: a bad one is a bug, so it throws. */
export function checkSettings(settings: MatchingSettings): void {
  if (typeof settings !== 'object' || settings === null) {
    throw new RangeError('settings are required: the promise, the shortlist size and weights')
  }
  const { promiseHours, minShortlist, maxShortlist, maxSuggestions, weights } = settings
  if (!isWhole(promiseHours, 1, 720)) {
    throw new RangeError('promiseHours must be a whole number of hours from 1 to 720')
  }
  if (!isWhole(minShortlist, 1, 50) || !isWhole(maxShortlist, minShortlist, 50)) {
    throw new RangeError('minShortlist and maxShortlist must be whole numbers, min <= max <= 50')
  }
  if (!isWhole(maxSuggestions, maxShortlist, 200)) {
    throw new RangeError('maxSuggestions must be a whole number from maxShortlist to 200')
  }
  if (typeof weights !== 'object' || weights === null) {
    throw new RangeError('weights are required')
  }
  const parts = [weights.similarity, weights.niceToHave, weights.overlap, weights.availability]
  if (!parts.every((w) => typeof w === 'number' && w >= 0 && w <= 100)) {
    throw new RangeError('each weight must be a number from 0 to 100')
  }
  if (parts.reduce((sum, w) => sum + w, 0) <= 0) {
    throw new RangeError('at least one weight must be above 0')
  }
}

// --- Reading values -----------------------------------------------------------------------

const ID = /^[A-Za-z0-9_-]{1,64}$/
const SKILL = /^[a-z0-9]+(?:[-.][a-z0-9]+)*$/
const CURRENCY = /^[A-Z]{3}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/
const CONTROL = /[\p{Cc}\p{Cs}]/u
/**
 * Characters that make text read differently from how it is stored: every format character
 * (direction marks and overrides, zero-width characters, soft hyphens, tag characters, a byte
 * order mark) and the line and paragraph separators.
 */
const HIDDEN = /[\p{Cf}\u2028\u2029]/u
/**
 * For a label a developer wrote, only what changes the order or meaning of the text: direction
 * overrides and isolates, tag characters, and line and paragraph separators. Joiners and soft
 * hyphens are everyday parts of emoji, Indic and Persian spelling and pasted text. Other
 * invisible characters are allowed in a label too; one that shows nothing is still empty.
 */
const REORDERING = /[\u202a-\u202e\u2066-\u2069\u2028\u2029\u{e0000}-\u{e007f}]/u
/** Hangul and Braille fillers and a musical null notehead: they draw nothing. */
const BLANK_LOOKING = /[\u115f\u1160\u2800\u3164\uffa0\u{1d159}]/gu
const SHOWS = /[\p{L}\p{N}\p{P}\p{S}]/u

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isId64 = (value: unknown): value is string => typeof value === 'string' && ID.test(value)

const isSkill = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 60 && SKILL.test(value)

const isIn = <T extends string>(list: readonly T[], value: unknown): value is T =>
  (list as readonly unknown[]).includes(value)

const fail = (field: string, message: string): { ok: false; problems: Problem[] } => ({
  ok: false,
  problems: [{ field, message }],
})

/** Milliseconds for a timestamp with a time zone, or null when it isn't one. */
function readTime(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const day = TIMESTAMP.exec(value)?.[1]
  if (!isDate(day)) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

/** A real day written as `YYYY-MM-DD`. */
function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE.test(value)) return false
  const ms = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(value)
}

/** `now`, which the caller takes from the server clock: a bad one is a bug, so it throws. */
function nowMillis(now: unknown): number {
  const ms = readTime(now)
  if (ms === null) {
    throw new RangeError(`now must be an ISO timestamp string with a time zone, got ${String(now)}`)
  }
  return ms
}

/** A time that reads and is not in the future, or null. */
function pastTime(value: unknown, nowMs: number): number | null {
  const ms = readTime(value)
  return ms === null || ms > nowMs + CLOCK_DRIFT_MS ? null : ms
}

/** Line breaks as one character, whichever kind a form sent. */
const oneKindOfLineBreak = (text: string) => text.replace(/\r\n?/g, '\n')

/** Text a person reads: something that shows, and nothing hidden. Line breaks are allowed. */
function textProblem(value: unknown, max: number, hidden = HIDDEN): string | null {
  if (typeof value !== 'string') return 'must be text.'
  if (value.length > max) return `must be ${max} characters or fewer.`
  if (CONTROL.test(value.replace(/\n/g, '')) || hidden.test(value)) {
    return 'holds characters that are hidden or that change how the text reads.'
  }
  if (!SHOWS.test(value.replace(BLANK_LOOKING, ''))) return 'is empty.'
  return null
}

// --- Profiles, briefs and their requirements ----------------------------------------------

export type Money = { cents: number; currency: string }

/**
 * Working hours in UTC, as minutes after midnight. `end` before `start` means the hours run
 * past midnight. The caller converts from the developer's time zone for the weeks that matter.
 */
export type WorkingHours = { start: number; end: number }

export type Evidence = {
  id: string
  kind: EvidenceKind
  /** The skills this evidence shows, as skill ids. */
  skills: string[]
  /** What it is, as the profile shows it, such as the name of a test. Never a raw report. */
  label: string
  /** A score out of 100, for a test. */
  score: number | null
}

/** A developer's profile as matching reads it. Other fields of the row are ignored. */
export type CandidateProfile = {
  profileId: string
  userId: UserId
  tier: Tier
  /** The profile has been approved and is live. */
  published: boolean
  /**
   * In search and matching: false while a re-certification step has lapsed or the listing is
   * paused (NXGP-48).
   */
  inMatching: boolean
  rate: Money | null
  availability: { hoursPerWeek: number; from: string } | null
  workingHours: WorkingHours | null
  evidence: Evidence[]
}

/** What a brief asks for, once the client has corrected what Scout understood (spec §12). */
export type Requirements = {
  /** Skills a developer must have evidence for, or Scout leaves them out. */
  mustHave: string[]
  /** Skills that rank a developer higher, and show as a gap when missing. */
  niceToHave: string[]
  /** The tiers the client wants, or null for every listed tier. */
  tiers: Tier[] | null
  hoursPerWeek: number | null
  /** The day the work starts: a developer free later shows it as a gap. */
  startBy: string | null
  /** The client team's working hours. */
  teamHours: WorkingHours | null
  /** The fewest hours of overlap with the team: a developer with less is left out. */
  minOverlapHours: number | null
  /** The most per hour: a developer above it, or in another currency, is left out. */
  maxRate: Money | null
}

export type Brief = {
  id: string
  buyerOrgId: OrganizationId
  status: BriefStatus
  receivedAt: string
  /** The staff member building the shortlist. */
  assignee: UserId | null
  requirements: Requirements
  sentAt: string | null
  /** From `receivedAt` to `sentAt`, recorded when the shortlist is sent. */
  timeToShortlistMs: number | null
}

const REQUIREMENT_KEYS = [
  'mustHave',
  'niceToHave',
  'tiers',
  'hoursPerWeek',
  'startBy',
  'teamHours',
  'minOverlapHours',
  'maxRate',
] as const satisfies readonly (keyof Requirements)[]

const isWindow = (value: unknown): value is WorkingHours =>
  isRecord(value) &&
  isWhole(value.start, 0, MINUTES_PER_DAY - 1) &&
  isWhole(value.end, 0, MINUTES_PER_DAY - 1) &&
  value.start !== value.end

const isMoney = (value: unknown): value is Money =>
  isRecord(value) &&
  isWhole(value.cents, 1, MAX_CENTS) &&
  typeof value.currency === 'string' &&
  CURRENCY.test(value.currency)

function readSkills(
  value: unknown,
  field: string,
  problems: Problem[],
  seen: Set<string>,
): string[] {
  if (!Array.isArray(value)) {
    problems.push({ field, message: `${field} must be a list of skills.` })
    return []
  }
  const skills: string[] = []
  value.forEach((skill: unknown, i) => {
    if (!isSkill(skill)) {
      problems.push({ field: `${field}[${i}]`, message: 'must be a skill id, such as "sql".' })
    } else if (seen.has(skill)) {
      problems.push({ field: `${field}[${i}]`, message: `"${skill}" is already listed.` })
    } else {
      seen.add(skill)
      skills.push(skill)
    }
  })
  return skills
}

/**
 * Whether a brief's requirements read, with every wrong field named. Every field is there,
 * with null for "not asked for", so a missing one is never read as "anything goes".
 */
export function validateRequirements(input: unknown): RuleResult<Requirements> {
  if (!isRecord(input)) return fail('requirements', 'The requirements could not be read.')
  const problems: Problem[] = []
  for (const key of Object.keys(input)) {
    if (!isIn(REQUIREMENT_KEYS, key)) {
      problems.push({ field: 'requirements', message: 'There is a field the brief does not have.' })
      break
    }
  }
  for (const key of REQUIREMENT_KEYS) {
    if (input[key] === undefined) {
      problems.push({ field: key, message: `${key} is missing. Use null when it isn't asked for.` })
    }
  }
  if (problems.length > 0) return { ok: false, problems }

  const seen = new Set<string>()
  const mustHave = readSkills(input.mustHave, 'mustHave', problems, seen)
  const niceToHave = readSkills(input.niceToHave, 'niceToHave', problems, seen)
  if (seen.size > MAX_SKILLS) {
    problems.push({ field: 'mustHave', message: `List ${MAX_SKILLS} skills or fewer in all.` })
  }

  let tiers: Tier[] | null = null
  if (input.tiers !== null) {
    if (!Array.isArray(input.tiers) || input.tiers.length === 0) {
      problems.push({ field: 'tiers', message: 'tiers must list at least one tier, or be null.' })
    } else {
      tiers = []
      for (const [i, tier] of (input.tiers as unknown[]).entries()) {
        if (!isIn(MATCHABLE_TIERS, tier)) {
          problems.push({
            field: `tiers[${i}]`,
            message: 'must be "certified" or "core". Verified developers are not listed.',
          })
        } else if (tiers.includes(tier)) {
          problems.push({ field: `tiers[${i}]`, message: `"${tier}" is already listed.` })
        } else tiers.push(tier)
      }
    }
  }

  const { hoursPerWeek, startBy, teamHours, minOverlapHours, maxRate } = input
  if (hoursPerWeek !== null && !isWhole(hoursPerWeek, 1, MAX_HOURS_PER_WEEK)) {
    problems.push({
      field: 'hoursPerWeek',
      message: `hoursPerWeek must be a whole number from 1 to ${MAX_HOURS_PER_WEEK}, or null.`,
    })
  }
  if (startBy !== null && !isDate(startBy)) {
    problems.push({ field: 'startBy', message: 'startBy must be a day such as 2027-01-04.' })
  }
  if (teamHours !== null && !isWindow(teamHours)) {
    problems.push({
      field: 'teamHours',
      message: 'teamHours must be a start and an end in minutes after midnight UTC, not equal.',
    })
  }
  if (minOverlapHours !== null) {
    const valid =
      typeof minOverlapHours === 'number' &&
      Number.isInteger(minOverlapHours * 2) &&
      minOverlapHours > 0 &&
      minOverlapHours <= 23.5
    if (!valid) {
      problems.push({
        field: 'minOverlapHours',
        message: 'minOverlapHours must be from 0.5 to 23.5, in half hours, or null.',
      })
    } else if (teamHours === null) {
      problems.push({
        field: 'minOverlapHours',
        message: 'Set the team’s working hours to ask for overlap with them.',
      })
    } else if (isWindow(teamHours) && minOverlapHours * 60 > windowLength(teamHours)) {
      problems.push({
        field: 'minOverlapHours',
        message: 'minOverlapHours is longer than the team’s working hours.',
      })
    }
  }
  if (maxRate !== null && !isMoney(maxRate)) {
    problems.push({
      field: 'maxRate',
      message: 'maxRate must be whole cents above 0 and a currency such as "USD", or null.',
    })
  }
  if (problems.length > 0) return { ok: false, problems }
  return {
    ok: true,
    value: {
      mustHave,
      niceToHave,
      tiers,
      hoursPerWeek: hoursPerWeek as number | null,
      startBy: startBy as string | null,
      teamHours: teamHours === null ? null : { ...(teamHours as WorkingHours) },
      minOverlapHours: minOverlapHours as number | null,
      maxRate: maxRate === null ? null : { ...(maxRate as Money) },
    },
  }
}

function readEvidence(value: unknown): Evidence | null {
  if (!isRecord(value) || !isId64(value.id) || !isIn(EVIDENCE_KINDS, value.kind)) return null
  const { skills, label, score } = value
  if (!Array.isArray(skills) || skills.length > MAX_SKILLS || !skills.every(isSkill)) return null
  if (new Set(skills).size !== skills.length) return null
  if (
    textProblem(label, MAX_LABEL_LENGTH, REORDERING) !== null ||
    (label as string).includes('\n')
  ) {
    return null
  }
  if (score !== null && !isWhole(score, 0, 100)) return null
  return { id: value.id, kind: value.kind, skills: [...skills], label: label as string, score }
}

/** A profile as matching reads it, or null when any part of it doesn't read. */
export function readProfile(value: unknown): CandidateProfile | null {
  if (!isRecord(value)) return null
  const { profileId, userId, tier, published, inMatching, rate, availability, workingHours } = value
  if (!isId64(profileId) || !isId('usr', userId) || !isIn(TIERS, tier)) return null
  if (typeof published !== 'boolean' || typeof inMatching !== 'boolean') return null
  if (rate !== null && !isMoney(rate)) return null
  if (availability !== null) {
    if (
      !isRecord(availability) ||
      !isWhole(availability.hoursPerWeek, 1, MAX_HOURS_PER_WEEK) ||
      !isDate(availability.from)
    ) {
      return null
    }
  }
  if (workingHours !== null && !isWindow(workingHours)) return null
  if (!Array.isArray(value.evidence) || value.evidence.length > MAX_EVIDENCE) return null
  const evidence: Evidence[] = []
  const ids = new Set<string>()
  for (const item of value.evidence as unknown[]) {
    const read = readEvidence(item)
    if (read === null || ids.has(read.id)) return null
    ids.add(read.id)
    evidence.push(read)
  }
  return {
    profileId,
    userId,
    tier,
    published,
    inMatching,
    rate: rate === null ? null : { cents: rate.cents, currency: rate.currency },
    availability:
      availability === null
        ? null
        : {
            hoursPerWeek: availability.hoursPerWeek as number,
            from: availability.from as string,
          },
    workingHours:
      workingHours === null ? null : { start: workingHours.start, end: workingHours.end },
    evidence,
  }
}

function readBrief(value: unknown): Brief | null {
  if (!isRecord(value) || !isId64(value.id) || !isId('org', value.buyerOrgId)) return null
  if (!isIn(BRIEF_STATUSES, value.status) || readTime(value.receivedAt) === null) return null
  if (value.assignee !== null && !isId('usr', value.assignee)) return null
  const requirements = validateRequirements(value.requirements)
  if (!requirements.ok) return null
  const { sentAt, timeToShortlistMs } = value
  const sent = value.status === 'sent'
  if (sent !== (sentAt !== null) || sent !== (timeToShortlistMs !== null)) return null
  if (
    sent &&
    (readTime(sentAt) === null || !isWhole(timeToShortlistMs, 0, Number.MAX_SAFE_INTEGER))
  ) {
    return null
  }
  // A brief is new exactly until someone is assigned to it.
  if ((value.status === 'new') !== (value.assignee === null)) return null
  return value as Brief
}

// --- Working hours ------------------------------------------------------------------------

function windowLength({ start, end }: WorkingHours): number {
  return end > start ? end - start : end + MINUTES_PER_DAY - start
}

/** How many minutes two sets of daily working hours share, counting hours past midnight. */
export function overlapMinutes(a: WorkingHours, b: WorkingHours): number {
  if (!isWindow(a) || !isWindow(b)) throw new RangeError('working hours do not read')
  const aEnd = a.start + windowLength(a)
  const bLength = windowLength(b)
  let shared = 0
  // Each set is shorter than a day, so only the copies a day either side can meet the other.
  for (const shift of [-MINUTES_PER_DAY, 0, MINUTES_PER_DAY]) {
    const bStart = b.start + shift
    shared += Math.max(0, Math.min(aEnd, bStart + bLength) - Math.max(a.start, bStart))
  }
  return shared
}

// --- Reasons, gaps and ranking ------------------------------------------------------------

/** What a reason or note points at on the profile: a piece of evidence, or a field. */
export type Citation = { kind: 'evidence'; id: string } | { kind: 'field'; field: ProfileField }

export type Reason =
  | { kind: 'skill'; skill: string; required: boolean; cites: Citation[] }
  | { kind: 'overlap'; minutes: number; cites: Citation[] }
  | { kind: 'availability'; from: string; hoursPerWeek: number; cites: Citation[] }
  | { kind: 'rate'; rate: Money; cites: Citation[] }

/**
 * Something worth checking. A missing skill or record has nothing on the profile to cite; the
 * others cite the field they come from.
 */
export type Gap =
  | { kind: 'skill_missing'; skill: string }
  | { kind: 'starts_later'; from: string; cites: Citation[] }
  | { kind: 'fewer_hours'; hoursPerWeek: number; cites: Citation[] }
  | { kind: 'no_overlap'; cites: Citation[] }
  | { kind: 'no_availability' }
  | { kind: 'no_working_hours' }

/** Why Scout left a developer out, counted for staff. Never shown as being about one person. */
export const EXCLUSIONS = [
  'unreadable',
  'duplicate',
  'not_listed',
  'tier',
  'must_have',
  'overlap',
  'rate',
  /** Nothing on the profile gives a reason for this brief, so Scout has nothing to cite. */
  'no_reason',
] as const
export type Exclusion = (typeof EXCLUSIONS)[number]

type Assessment =
  | { excluded: Exclusion }
  | {
      excluded: null
      reasons: Reason[]
      gaps: Gap[]
      /** Each part of the score but similarity, from 0 to 1. */
      parts: Omit<RankWeights, 'similarity'>
    }

const field = (name: ProfileField): Citation => ({ kind: 'field', field: name })

/** The evidence that shows a skill, in the order the profile lists it. */
const evidenceFor = (profile: CandidateProfile, skill: string): Citation[] =>
  profile.evidence
    .filter((item) => item.skills.includes(skill))
    .slice(0, MAX_CITES)
    .map((item) => ({ kind: 'evidence' as const, id: item.id }))

function assess(req: Requirements, profile: CandidateProfile): Assessment {
  if (!profile.published || !profile.inMatching) return { excluded: 'not_listed' }
  if (!isIn(MATCHABLE_TIERS, profile.tier)) return { excluded: 'not_listed' }
  if (req.tiers !== null && !req.tiers.includes(profile.tier)) return { excluded: 'tier' }

  const reasons: Reason[] = []
  const gaps: Gap[] = []
  for (const skill of req.mustHave) {
    const cites = evidenceFor(profile, skill)
    if (cites.length === 0) return { excluded: 'must_have' }
    reasons.push({ kind: 'skill', skill, required: true, cites })
  }

  let overlap = 0
  if (req.teamHours !== null) {
    if (profile.workingHours === null) {
      if (req.minOverlapHours !== null) return { excluded: 'overlap' }
      gaps.push({ kind: 'no_working_hours' })
    } else {
      const minutes = overlapMinutes(req.teamHours, profile.workingHours)
      if (req.minOverlapHours !== null && minutes < req.minOverlapHours * 60) {
        return { excluded: 'overlap' }
      }
      if (minutes > 0) {
        reasons.push({ kind: 'overlap', minutes, cites: [field('workingHours')] })
      } else gaps.push({ kind: 'no_overlap', cites: [field('workingHours')] })
      overlap = minutes / windowLength(req.teamHours)
    }
  }

  if (req.maxRate !== null) {
    const { rate } = profile
    if (rate === null || rate.currency !== req.maxRate.currency || rate.cents > req.maxRate.cents) {
      return { excluded: 'rate' }
    }
    reasons.push({ kind: 'rate', rate: { ...rate }, cites: [field('rate')] })
  }

  let met = 0
  for (const skill of req.niceToHave) {
    const cites = evidenceFor(profile, skill)
    if (cites.length === 0) gaps.push({ kind: 'skill_missing', skill })
    else {
      met++
      reasons.push({ kind: 'skill', skill, required: false, cites })
    }
  }

  let availability = 0
  const asked = (req.startBy === null ? 0 : 1) + (req.hoursPerWeek === null ? 0 : 1)
  if (asked > 0) {
    const free = profile.availability
    if (free === null) gaps.push({ kind: 'no_availability' })
    else {
      let fine = 0
      if (req.startBy !== null) {
        if (free.from > req.startBy) {
          gaps.push({ kind: 'starts_later', from: free.from, cites: [field('availability')] })
        } else fine++
      }
      if (req.hoursPerWeek !== null) {
        if (free.hoursPerWeek < req.hoursPerWeek) {
          gaps.push({
            kind: 'fewer_hours',
            hoursPerWeek: free.hoursPerWeek,
            cites: [field('availability')],
          })
        } else fine++
      }
      if (fine === asked) {
        reasons.push({
          kind: 'availability',
          from: free.from,
          hoursPerWeek: free.hoursPerWeek,
          cites: [field('availability')],
        })
      }
      availability = fine / asked
    }
  }

  // Every suggestion has a reason that cites the profile; similarity alone is not one.
  if (reasons.length === 0) return { excluded: 'no_reason' }
  return {
    excluded: null,
    reasons,
    gaps,
    parts: {
      niceToHave: req.niceToHave.length === 0 ? 0 : met / req.niceToHave.length,
      overlap,
      availability,
    },
  }
}

export type Match = {
  /** The developer is one Scout can suggest for this brief. */
  eligible: boolean
  /** Why not, when the developer is left out. */
  excluded: Exclusion | null
  reasons: Reason[]
  gaps: Gap[]
}

/**
 * The reasons and gaps for one developer against a brief's requirements, each citing what is
 * on the profile. A profile that does not read is left out, as `unreadable`.
 */
export function matchReasons(requirements: Requirements, profile: unknown): RuleResult<Match> {
  const req = validateRequirements(requirements)
  if (!req.ok) return req
  const read = readProfile(profile)
  if (read === null) {
    return { ok: true, value: { eligible: false, excluded: 'unreadable', reasons: [], gaps: [] } }
  }
  const result = assess(req.value, read)
  return {
    ok: true,
    value:
      result.excluded === null
        ? { eligible: true, excluded: null, reasons: result.reasons, gaps: result.gaps }
        : { eligible: false, excluded: result.excluded, reasons: [], gaps: [] },
  }
}

/** A developer to rank, with their pgvector similarity to the brief, from -1 to 1. */
export type Candidate = { profile: unknown; similarity: unknown }

export type Suggestion = {
  rank: number
  profileId: string
  userId: UserId
  /** From 0 to 1, for ordering only: never shown as a grade of the person. */
  score: number
  reasons: Reason[]
  gaps: Gap[]
}

export type Ranking = {
  briefId: string
  /** Every developer looked at, including those left out: excluded, notShown and suggestions. */
  checked: number
  excluded: Record<Exclusion, number>
  /** Developers who fit but ranked below the most suggestions shown. */
  notShown: number
  suggestions: Suggestion[]
}

/**
 * Scout's ranked suggestions for a brief: the developers who pass the filters (listed, in a
 * tier the client wants, with evidence for every must-have skill, enough overlap, within the
 * rate, and at least one reason that cites their profile), ordered by score, with reasons
 * and gaps. The score mixes the pgvector similarity
 * with the share of nice-to-have skills, overlap and availability, by the weights in the
 * settings. Ties go by profile id, so the order is the same every time.
 */
export function rankCandidates(
  brief: Brief,
  candidates: readonly Candidate[],
  settings: MatchingSettings,
): RuleResult<Ranking> {
  checkSettings(settings)
  if (!isRecord(brief) || !isId64(brief.id)) return fail('brief', 'The brief could not be read.')
  const req = validateRequirements(brief.requirements)
  if (!req.ok) return req
  if (!Array.isArray(candidates)) {
    return fail('candidates', 'The developers to rank could not be read.')
  }

  const excluded = Object.fromEntries(EXCLUSIONS.map((e) => [e, 0])) as Record<Exclusion, number>
  const read: { profile: CandidateProfile; similarity: number }[] = []
  const counts = new Map<string, number>()
  for (const candidate of candidates as unknown[]) {
    const profile = isRecord(candidate) ? readProfile(candidate.profile) : null
    const similarity = isRecord(candidate) ? candidate.similarity : undefined
    if (
      profile === null ||
      typeof similarity !== 'number' ||
      !Number.isFinite(similarity) ||
      similarity < -1 ||
      similarity > 1
    ) {
      excluded.unreadable++
      continue
    }
    counts.set(profile.profileId, (counts.get(profile.profileId) ?? 0) + 1)
    read.push({ profile, similarity })
  }

  const { weights } = settings
  const total = weights.similarity + weights.niceToHave + weights.overlap + weights.availability
  const ranked: Omit<Suggestion, 'rank'>[] = []
  for (const { profile, similarity } of read) {
    // Two rows for one profile can't both be right, so neither is used.
    if ((counts.get(profile.profileId) ?? 0) > 1) {
      excluded.duplicate++
      continue
    }
    const result = assess(req.value, profile)
    if (result.excluded !== null) {
      excluded[result.excluded]++
      continue
    }
    const parts = { ...result.parts, similarity: Math.max(0, similarity) }
    const sum =
      weights.similarity * parts.similarity +
      weights.niceToHave * parts.niceToHave +
      weights.overlap * parts.overlap +
      weights.availability * parts.availability
    ranked.push({
      profileId: profile.profileId,
      userId: profile.userId,
      score: Math.round((sum / total) * 1e6) / 1e6,
      reasons: result.reasons,
      gaps: result.gaps,
    })
  }
  ranked.sort(
    (a, b) =>
      b.score - a.score || (a.profileId < b.profileId ? -1 : a.profileId > b.profileId ? 1 : 0),
  )
  return {
    ok: true,
    value: {
      briefId: brief.id,
      checked: candidates.length,
      excluded,
      notShown: Math.max(0, ranked.length - settings.maxSuggestions),
      suggestions: ranked
        .slice(0, settings.maxSuggestions)
        .map((suggestion, i) => ({ rank: i + 1, ...suggestion })),
    },
  }
}

// --- Who is acting ------------------------------------------------------------------------

export type MatchingActor =
  | { role: 'staff'; userId: UserId }
  | { role: 'client'; userId: UserId; orgId: OrganizationId }
  /** An automated process: Scout, or a scheduled job. */
  | { role: 'system'; id: string }

/** Events for the outbox: ids only, never what a person wrote. */
export type MatchingEvent = {
  type: 'brief.assigned' | 'shortlist.updated' | 'shortlist.ready'
  briefId: string
  buyerOrgId: OrganizationId
  profileId?: string
  change?: 'added' | 'removed' | 'moved' | 'note_drafted' | 'note_edited' | 'note_checked'
}

function checkStaff(actor: MatchingActor): RuleResult<UserId> {
  if (isRecord(actor) && actor.role === 'system') {
    return fail('actor', "Scout and other automated jobs can't do this. A staff member does.")
  }
  if (!isRecord(actor) || actor.role !== 'staff' || !isId('usr', actor.userId)) {
    return fail('actor', 'Only NXGP staff can do this.')
  }
  return { ok: true, value: actor.userId }
}

type WriteOptions = { actor: MatchingActor; now: string }

function checkOptions(options: WriteOptions): number {
  if (!isRecord(options)) throw new RangeError('options are required: the actor and now')
  return nowMillis(options.now)
}

// --- The brief queue ----------------------------------------------------------------------

/**
 * Assigns a brief to a staff member, who builds its shortlist. A new brief moves to
 * `shortlisting`. A brief whose shortlist was sent can't be reassigned. The caller checks that
 * the assignee is on staff.
 */
export function assignBrief<T extends Brief>(
  brief: T,
  assignee: UserId,
  options: WriteOptions,
): RuleResult<{ brief: T & { status: 'shortlisting'; assignee: UserId }; event: MatchingEvent }> {
  const nowMs = checkOptions(options)
  const staff = checkStaff(options.actor)
  if (!staff.ok) return staff
  const read = readBrief(brief)
  if (read === null || pastTime(read.receivedAt, nowMs) === null) {
    return fail('brief', 'The brief could not be read.')
  }
  if (read.status === 'sent') return fail('brief', 'The shortlist for this brief was sent.')
  if (!isId('usr', assignee)) return fail('assignee', 'Who to assign could not be read.')
  if (read.assignee === assignee) return fail('assignee', 'The brief is already assigned to them.')
  return {
    ok: true,
    value: {
      brief: { ...brief, status: 'shortlisting', assignee },
      event: { type: 'brief.assigned', briefId: read.id, buyerOrgId: read.buyerOrgId },
    },
  }
}

export type QueueEntry = {
  briefId: string
  buyerOrgId: OrganizationId
  status: BriefStatus
  assignee: UserId | null
  receivedAt: string
  /** When the promise runs out. */
  dueAt: string
  /** Until `dueAt`, below 0 once it has passed; null once the shortlist is sent. */
  msLeft: number | null
  overdue: boolean
  /** More than half the promise has gone and the shortlist isn't sent. */
  pastHalfway: boolean
  /** For a sent brief: the time it took, and whether that was within the promise. */
  timeToShortlistMs: number | null
  withinPromise: boolean | null
}

/**
 * The Ops brief queue: briefs still open first, the one with the least time left at the top,
 * then sent briefs, the latest first. A brief that does not read, that was received in the
 * future, or whose id comes more than once is listed in `failures` by its place in the input,
 * and the others still come back.
 */
export function briefQueue(
  briefs: readonly Brief[],
  now: string,
  settings: MatchingSettings,
): { entries: QueueEntry[]; failures: { index: number; briefId: string | null }[] } {
  checkSettings(settings)
  const nowMs = nowMillis(now)
  if (!Array.isArray(briefs)) throw new RangeError('briefs must be a list')
  const promiseMs = settings.promiseHours * HOUR_MS
  const entries: (QueueEntry & { order: number })[] = []
  const failures: { index: number; briefId: string | null }[] = []
  // Two rows for one brief can't both be right, so neither is used.
  const counts = new Map<unknown, number>()
  for (const value of briefs as unknown[]) {
    const id = isRecord(value) ? value.id : undefined
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  ;(briefs as unknown[]).forEach((value, index) => {
    const brief = readBrief(value)
    const received = brief === null ? null : pastTime(brief.receivedAt, nowMs)
    const sent = brief?.sentAt == null ? null : pastTime(brief.sentAt, nowMs)
    if (
      brief === null ||
      received === null ||
      (counts.get(brief.id) ?? 0) > 1 ||
      (brief.status === 'sent' && (sent === null || sent - received !== brief.timeToShortlistMs))
    ) {
      const id = isRecord(value) && isId64(value.id) ? value.id : null
      failures.push({ index, briefId: id })
      return
    }
    const dueMs = received + promiseMs
    const open = brief.status !== 'sent'
    entries.push({
      briefId: brief.id,
      buyerOrgId: brief.buyerOrgId,
      status: brief.status,
      assignee: brief.assignee,
      receivedAt: brief.receivedAt,
      dueAt: new Date(dueMs).toISOString(),
      msLeft: open ? dueMs - nowMs : null,
      overdue: open && nowMs > dueMs,
      pastHalfway: open && nowMs - received > promiseMs / 2,
      timeToShortlistMs: brief.timeToShortlistMs,
      withinPromise: open ? null : (brief.timeToShortlistMs as number) <= promiseMs,
      order: open ? dueMs : -(sent as number),
    })
  })
  entries.sort((a, b) => {
    const aOpen = a.msLeft !== null
    const bOpen = b.msLeft !== null
    if (aOpen !== bOpen) return aOpen ? -1 : 1
    return a.order - b.order || (a.briefId < b.briefId ? -1 : a.briefId > b.briefId ? 1 : 0)
  })
  return { entries: entries.map(({ order: _order, ...entry }) => entry), failures }
}

/**
 * The median time from brief to shortlist over the sent briefs in a queue, in milliseconds,
 * or null when none was sent. The caller picks the briefs, such as those sent this month.
 */
export function medianTimeToShortlist(entries: readonly QueueEntry[]): number | null {
  if (!Array.isArray(entries)) throw new RangeError('entries must be a list')
  const times = (entries as unknown[])
    .map((entry) => (isRecord(entry) ? entry.timeToShortlistMs : null))
    .filter((ms): ms is number => isWhole(ms, 0, Number.MAX_SAFE_INTEGER))
    .sort((a, b) => a - b)
  if (times.length === 0) return null
  const middle = Math.floor(times.length / 2)
  return times.length % 2 === 1
    ? (times[middle] as number)
    : Math.floor(((times[middle - 1] as number) + (times[middle] as number)) / 2)
}

// --- The shortlist ------------------------------------------------------------------------

/** A "why they fit" note, which the client sees. */
export type NoteDraft = { text: string; cites: Citation[] }

export type ShortlistNote = NoteDraft & {
  /** Scout, or the staff member who last wrote it. */
  writtenBy: typeof SCOUT | UserId
  /**
   * Scout drafted the note, even if staff have since changed the words: the client's view says
   * so ("Scout draft, checked by NXGP").
   */
  scoutDrafted: boolean
  writtenAt: string
  /** The staff member who checked it, which every note needs before the shortlist is sent. */
  checkedBy: UserId | null
  checkedAt: string | null
}

export type ShortlistEntry = {
  profileId: string
  userId: UserId
  addedBy: UserId
  addedAt: string
  note: ShortlistNote | null
}

/** A brief's shortlist, in the order the client sees it. */
export type Shortlist = {
  briefId: string
  entries: ShortlistEntry[]
  sentAt: string | null
  sentBy: UserId | null
}

export function newShortlist(briefId: string): Shortlist {
  if (!isId64(briefId)) throw new RangeError('briefId does not read')
  return { briefId, entries: [], sentAt: null, sentBy: null }
}

const isCitation = (value: unknown): value is Citation =>
  isRecord(value) &&
  ((value.kind === 'evidence' && isId64(value.id) && Object.keys(value).length === 2) ||
    (value.kind === 'field' &&
      isIn(PROFILE_FIELDS, value.field) &&
      Object.keys(value).length === 2))

const citationKey = (cite: Citation) =>
  cite.kind === 'evidence' ? `evidence:${cite.id}` : `field:${cite.field}`

function noteReads(note: unknown): note is ShortlistNote {
  if (!isRecord(note) || typeof note.text !== 'string' || !Array.isArray(note.cites)) return false
  if (!note.cites.every(isCitation)) return false
  if (note.writtenBy !== SCOUT && !isId('usr', note.writtenBy)) return false
  if (typeof note.scoutDrafted !== 'boolean') return false
  // A note Scout wrote last is Scout's draft.
  if (note.writtenBy === SCOUT && !note.scoutDrafted) return false
  if (readTime(note.writtenAt) === null) return false
  if (note.checkedBy === null) return note.checkedAt === null
  return isId('usr', note.checkedBy) && readTime(note.checkedAt) !== null
}

function entryReads(entry: unknown): entry is ShortlistEntry {
  return (
    isRecord(entry) &&
    isId64(entry.profileId) &&
    isId('usr', entry.userId) &&
    isId('usr', entry.addedBy) &&
    readTime(entry.addedAt) !== null &&
    (entry.note === null || noteReads(entry.note))
  )
}

function shortlistReads(shortlist: unknown, briefId: string): shortlist is Shortlist {
  if (!isRecord(shortlist) || shortlist.briefId !== briefId) return false
  if (!Array.isArray(shortlist.entries) || !shortlist.entries.every(entryReads)) return false
  const ids = new Set(shortlist.entries.map((entry: ShortlistEntry) => entry.profileId))
  if (ids.size !== shortlist.entries.length) return false
  if (shortlist.sentAt === null) return shortlist.sentBy === null
  return readTime(shortlist.sentAt) !== null && isId('usr', shortlist.sentBy)
}

type Editing = { brief: Brief; shortlist: Shortlist; nowMs: number; at: string }

/** The checks every change to a shortlist starts with: the brief is being shortlisted. */
function checkEditing(
  brief: Brief,
  shortlist: Shortlist,
  options: WriteOptions,
): RuleResult<Editing> {
  const nowMs = checkOptions(options)
  const read = readBrief(brief)
  if (read === null || pastTime(read.receivedAt, nowMs) === null) {
    return fail('brief', 'The brief could not be read.')
  }
  if (!shortlistReads(shortlist, read.id)) {
    return fail('shortlist', 'The shortlist could not be read.')
  }
  if (read.status === 'sent' || shortlist.sentAt !== null) {
    return fail('shortlist', 'The shortlist was sent, so it can no longer change.')
  }
  if (read.status !== 'shortlisting') {
    return fail('brief', 'Assign the brief to a staff member first.')
  }
  return { ok: true, value: { brief: read, shortlist, nowMs, at: new Date(nowMs).toISOString() } }
}

const event = (
  brief: Brief,
  profileId: string,
  change: NonNullable<MatchingEvent['change']>,
): MatchingEvent => ({
  type: 'shortlist.updated',
  briefId: brief.id,
  buyerOrgId: brief.buyerOrgId,
  profileId,
  change,
})

type ShortlistChange = { shortlist: Shortlist; event: MatchingEvent }

/**
 * Adds a developer from Scout's suggestions for this brief to the end of the shortlist. Only
 * a staff member can, only from the ranking shown for this brief, and only up to the most a
 * shortlist holds. The note starts empty, for Scout to draft.
 */
export function addToShortlist(
  brief: Brief,
  shortlist: Shortlist,
  ranking: Ranking,
  profileId: string,
  options: WriteOptions & { settings: MatchingSettings },
): RuleResult<ShortlistChange> {
  checkOptions(options)
  checkSettings(options.settings)
  const staff = checkStaff(options.actor)
  if (!staff.ok) return staff
  const editing = checkEditing(brief, shortlist, options)
  if (!editing.ok) return editing
  const { brief: read, at } = editing.value
  if (!isRecord(ranking) || ranking.briefId !== read.id || !Array.isArray(ranking.suggestions)) {
    return fail('ranking', 'Scout’s suggestions for this brief could not be read.')
  }
  const found = isId64(profileId)
    ? ranking.suggestions.filter((s: unknown) => isRecord(s) && s.profileId === profileId)
    : []
  // A ranking that lists someone twice can't say which row is right.
  const suggestion = found.length === 1 ? found[0] : undefined
  if (suggestion === undefined || !isId('usr', suggestion.userId)) {
    return fail('profileId', 'Add developers from Scout’s list for this brief.')
  }
  if (shortlist.entries.some((entry) => entry.profileId === profileId)) {
    return fail('profileId', 'This developer is already on the shortlist.')
  }
  if (shortlist.entries.length >= options.settings.maxShortlist) {
    return fail(
      'shortlist',
      `A shortlist holds ${options.settings.maxShortlist} people at most. Remove someone first.`,
    )
  }
  const entry: ShortlistEntry = {
    profileId,
    userId: suggestion.userId,
    addedBy: staff.value,
    addedAt: at,
    note: null,
  }
  return {
    ok: true,
    value: {
      shortlist: { ...shortlist, entries: [...shortlist.entries, entry] },
      event: event(read, profileId, 'added'),
    },
  }
}

/** Takes a developer off the shortlist, with their note. Only a staff member can. */
export function removeFromShortlist(
  brief: Brief,
  shortlist: Shortlist,
  profileId: string,
  options: WriteOptions,
): RuleResult<ShortlistChange> {
  checkOptions(options)
  const staff = checkStaff(options.actor)
  if (!staff.ok) return staff
  const editing = checkEditing(brief, shortlist, options)
  if (!editing.ok) return editing
  if (!shortlist.entries.some((entry) => entry.profileId === profileId)) {
    return fail('profileId', 'This developer is not on the shortlist.')
  }
  return {
    ok: true,
    value: {
      shortlist: {
        ...shortlist,
        entries: shortlist.entries.filter((entry) => entry.profileId !== profileId),
      },
      event: event(editing.value.brief, profileId, 'removed'),
    },
  }
}

/** Moves a developer to a place on the shortlist, counted from 1. Only a staff member can. */
export function moveInShortlist(
  brief: Brief,
  shortlist: Shortlist,
  profileId: string,
  position: number,
  options: WriteOptions,
): RuleResult<ShortlistChange> {
  checkOptions(options)
  const staff = checkStaff(options.actor)
  if (!staff.ok) return staff
  const editing = checkEditing(brief, shortlist, options)
  if (!editing.ok) return editing
  const from = shortlist.entries.findIndex((entry) => entry.profileId === profileId)
  if (from === -1) return fail('profileId', 'This developer is not on the shortlist.')
  if (!isWhole(position, 1, shortlist.entries.length)) {
    return fail('position', `position must be from 1 to ${shortlist.entries.length}.`)
  }
  if (position - 1 === from) return fail('position', 'This developer is already in that place.')
  const entries = shortlist.entries.filter((entry) => entry.profileId !== profileId)
  entries.splice(position - 1, 0, shortlist.entries[from] as ShortlistEntry)
  return {
    ok: true,
    value: {
      shortlist: { ...shortlist, entries },
      event: event(editing.value.brief, profileId, 'moved'),
    },
  }
}

const CONTACT_NAMES = {
  email: 'an email address',
  phone: 'a phone number',
  link: 'a link',
  handle: 'a messaging handle',
} as const

/**
 * Whether a note reads, and cites only what the developer's profile holds: at least one
 * piece of evidence or field, each once. A field cites a value that is set. The client sees
 * the note before any intro, so it can't hold contact details.
 */
export function checkNote(draft: NoteDraft, profile: unknown): Problem[] {
  if (!isRecord(draft)) return [{ field: 'note', message: 'The note could not be read.' }]
  const read = readProfile(profile)
  if (read === null)
    return [{ field: 'profile', message: 'The developer’s profile could not be read.' }]
  const problems: Problem[] = []
  const words = typeof draft.text === 'string' ? oneKindOfLineBreak(draft.text) : draft.text
  const text = textProblem(words, MAX_NOTE_LENGTH)
  if (text !== null) problems.push({ field: 'note.text', message: `The note ${text}` })
  else {
    const found = findContactDetails(words as string)
    if (found.length > 0) {
      problems.push({
        field: 'note.text',
        message: `The note seems to hold ${CONTACT_NAMES[found[0] as keyof typeof CONTACT_NAMES]}. Clients don’t get contact details before an intro.`,
      })
    }
  }
  const { cites } = draft
  if (!Array.isArray(cites) || cites.length === 0) {
    problems.push({ field: 'note.cites', message: 'The note must cite something on the profile.' })
    return problems
  }
  if (cites.length > MAX_CITES) {
    problems.push({ field: 'note.cites', message: `Cite ${MAX_CITES} things or fewer.` })
  }
  const seen = new Set<string>()
  ;(cites as unknown[]).forEach((cite, i) => {
    const at = `note.cites[${i}]`
    if (!isCitation(cite)) {
      problems.push({ field: at, message: 'must be a piece of evidence or a profile field.' })
      return
    }
    const key = citationKey(cite)
    if (seen.has(key)) {
      problems.push({ field: at, message: 'is already cited.' })
      return
    }
    seen.add(key)
    const exists =
      cite.kind === 'evidence'
        ? read.evidence.some((item) => item.id === cite.id)
        : read[cite.field] !== null
    if (!exists) problems.push({ field: at, message: 'is not on the developer’s profile.' })
  })
  return problems
}

type NoteTarget = { editing: Editing; index: number; entry: ShortlistEntry }

function findEntry(
  brief: Brief,
  shortlist: Shortlist,
  profileId: string,
  profile: unknown,
  options: WriteOptions,
): RuleResult<NoteTarget & { profile: CandidateProfile }> {
  const editing = checkEditing(brief, shortlist, options)
  if (!editing.ok) return editing
  const index = shortlist.entries.findIndex((entry) => entry.profileId === profileId)
  if (index === -1) return fail('profileId', 'This developer is not on the shortlist.')
  const entry = shortlist.entries[index] as ShortlistEntry
  const read = readProfile(profile)
  if (read === null || read.profileId !== profileId || read.userId !== entry.userId) {
    return fail('profile', 'The developer’s profile could not be read.')
  }
  return { ok: true, value: { editing: editing.value, index, entry, profile: read } }
}

function withNote(
  { editing, index, entry }: NoteTarget,
  note: ShortlistNote,
  change: 'note_drafted' | 'note_edited' | 'note_checked',
): RuleResult<ShortlistChange> {
  const entries = [...editing.shortlist.entries]
  entries[index] = { ...entry, note }
  return {
    ok: true,
    value: {
      shortlist: { ...editing.shortlist, entries },
      event: event(editing.brief, entry.profileId, change),
    },
  }
}

const copyNote = (draft: NoteDraft): NoteDraft => ({
  text: oneKindOfLineBreak(draft.text),
  cites: draft.cites.map((cite) => ({ ...cite })),
})

/**
 * Saves Scout's draft of a "why they fit" note. Only Scout drafts, and a draft never replaces
 * a note that a staff member wrote or checked. A draft is not checked: a staff member edits or
 * checks it before the shortlist can be sent.
 */
export function draftNote(
  brief: Brief,
  shortlist: Shortlist,
  profileId: string,
  draft: NoteDraft,
  profile: unknown,
  options: WriteOptions,
): RuleResult<ShortlistChange> {
  checkOptions(options)
  const { actor } = options
  if (!isRecord(actor) || actor.role !== 'system' || actor.id !== SCOUT) {
    return fail('actor', 'Only Scout drafts a note. Staff edit it.')
  }
  const target = findEntry(brief, shortlist, profileId, profile, options)
  if (!target.ok) return target
  const { entry, profile: read, editing } = target.value
  if (entry.note !== null && (entry.note.writtenBy !== SCOUT || entry.note.checkedBy !== null)) {
    return fail('note', 'A staff member wrote or checked this note. Scout doesn’t replace it.')
  }
  const problems = checkNote(draft, read)
  if (problems.length > 0) return { ok: false, problems }
  return withNote(
    target.value,
    {
      ...copyNote(draft),
      writtenBy: SCOUT,
      scoutDrafted: true,
      writtenAt: editing.at,
      checkedBy: null,
      checkedAt: null,
    },
    'note_drafted',
  )
}

/**
 * Saves a staff member's wording of a note, which counts as checked by them. A note Scout
 * drafted stays marked as Scout's draft, however much of it staff change.
 */
export function editNote(
  brief: Brief,
  shortlist: Shortlist,
  profileId: string,
  draft: NoteDraft,
  profile: unknown,
  options: WriteOptions,
): RuleResult<ShortlistChange> {
  checkOptions(options)
  const staff = checkStaff(options.actor)
  if (!staff.ok) return staff
  const target = findEntry(brief, shortlist, profileId, profile, options)
  if (!target.ok) return target
  const { profile: read, editing, entry } = target.value
  const problems = checkNote(draft, read)
  if (problems.length > 0) return { ok: false, problems }
  if (
    entry.note !== null &&
    entry.note.checkedBy === staff.value &&
    entry.note.text === oneKindOfLineBreak(draft.text) &&
    entry.note.cites.map(citationKey).join() === draft.cites.map(citationKey).join()
  ) {
    return fail('note', 'Nothing in the note changed.')
  }
  return withNote(
    target.value,
    {
      ...copyNote(draft),
      writtenBy: staff.value,
      scoutDrafted: entry.note?.scoutDrafted ?? false,
      writtenAt: editing.at,
      checkedBy: staff.value,
      checkedAt: editing.at,
    },
    'note_edited',
  )
}

/**
 * Records that a staff member read Scout's draft and keeps it as it is. The draft is checked
 * against the profile again, as it is now.
 */
export function approveNote(
  brief: Brief,
  shortlist: Shortlist,
  profileId: string,
  profile: unknown,
  options: WriteOptions,
): RuleResult<ShortlistChange> {
  checkOptions(options)
  const staff = checkStaff(options.actor)
  if (!staff.ok) return staff
  const target = findEntry(brief, shortlist, profileId, profile, options)
  if (!target.ok) return target
  const { entry, profile: read, editing } = target.value
  if (entry.note === null) return fail('note', 'There is no note to check yet.')
  if (entry.note.checkedBy !== null) return fail('note', 'This note is already checked.')
  const problems = checkNote(entry.note, read)
  if (problems.length > 0) return { ok: false, problems }
  return withNote(
    target.value,
    { ...entry.note, checkedBy: staff.value, checkedAt: editing.at },
    'note_checked',
  )
}

/** Why someone on the shortlist can no longer be sent, by what the brief's filters found. */
const NO_LONGER: Record<Exclusion, string> = {
  unreadable: 'The developer’s profile could not be read.',
  duplicate: 'The developer’s profile could not be read.',
  not_listed: 'This developer is no longer listed for this brief.',
  tier: 'This developer is no longer listed for this brief.',
  must_have: 'This developer no longer has evidence for every must-have skill.',
  overlap: 'This developer no longer overlaps the team’s hours enough.',
  rate: 'This developer’s rate is now above the brief’s maximum rate.',
  no_reason: 'Nothing on this developer’s profile gives a reason for this brief any more.',
}

export type TimeToShortlist = {
  receivedAt: string
  sentAt: string
  ms: number
  withinPromise: boolean
}

/**
 * Sends the shortlist to the client: only a staff member can, with between the fewest and the
 * most people the settings allow. Every person must still pass the brief's filters on their
 * profile as it is now (listed, in a tier the client wants, with the must-haves, overlap and
 * rate), and every note must be checked by staff and still cite only what is on the profile.
 * Records the time from the brief to the shortlist. The link and the email to the client are
 * the client shortlist's own (story 3.5).
 */
export function sendShortlist<T extends Brief>(
  brief: T,
  shortlist: Shortlist,
  profiles: readonly unknown[],
  options: WriteOptions & { settings: MatchingSettings },
): RuleResult<{
  brief: T & { status: 'sent'; sentAt: string; timeToShortlistMs: number }
  shortlist: Shortlist & { sentAt: string; sentBy: UserId }
  timeToShortlist: TimeToShortlist
  event: MatchingEvent
}> {
  checkOptions(options)
  checkSettings(options.settings)
  const staff = checkStaff(options.actor)
  if (!staff.ok) return staff
  const editing = checkEditing(brief, shortlist, options)
  if (!editing.ok) return editing
  const { brief: read, nowMs } = editing.value
  const { minShortlist, maxShortlist, promiseHours } = options.settings
  const count = shortlist.entries.length
  if (count < minShortlist || count > maxShortlist) {
    return fail(
      'shortlist',
      `A shortlist that is sent holds ${minShortlist} to ${maxShortlist} people. This one has ${count}.`,
    )
  }
  if (!Array.isArray(profiles)) return fail('profiles', 'The profiles could not be read.')

  const byId = new Map<string, CandidateProfile | null>()
  for (const value of profiles as unknown[]) {
    const profile = readProfile(value)
    const id = isRecord(value) && isId64(value.profileId) ? value.profileId : null
    if (id === null) continue
    // Two rows for one profile can't both be right.
    byId.set(id, byId.has(id) ? null : profile)
  }
  const problems: Problem[] = []
  shortlist.entries.forEach((entry, i) => {
    const at = `entries[${i}]`
    const profile = byId.get(entry.profileId)
    if (profile === undefined || profile === null || profile.userId !== entry.userId) {
      problems.push({ field: at, message: 'The developer’s profile could not be read.' })
      return
    }
    // The brief's filters again, on the profile as it is now.
    const now = assess(read.requirements, profile).excluded
    if (now !== null) problems.push({ field: at, message: NO_LONGER[now] })
    if (entry.note === null) {
      problems.push({ field: `${at}.note`, message: 'This developer has no "why they fit" note.' })
      return
    }
    if (entry.note.checkedBy === null) {
      problems.push({
        field: `${at}.note`,
        message: 'Scout’s draft has not been checked by staff.',
      })
    }
    for (const problem of checkNote(entry.note, profile)) {
      problems.push({ field: `${at}.${problem.field}`, message: problem.message })
    }
  })
  if (problems.length > 0) return { ok: false, problems }

  // A brief stamped a little ahead by another server's clock is sent when it came in, never
  // before, so the time taken reads back the same from the two times.
  const receivedMs = readTime(read.receivedAt) as number
  const sentMs = Math.max(nowMs, receivedMs)
  const sentAt = new Date(sentMs).toISOString()
  const ms = sentMs - receivedMs
  return {
    ok: true,
    value: {
      brief: { ...brief, status: 'sent', sentAt, timeToShortlistMs: ms },
      shortlist: { ...shortlist, sentAt, sentBy: staff.value },
      timeToShortlist: {
        receivedAt: read.receivedAt,
        sentAt,
        ms,
        withinPromise: ms <= promiseHours * HOUR_MS,
      },
      event: { type: 'shortlist.ready', briefId: read.id, buyerOrgId: read.buyerOrgId },
    },
  }
}

// --- Compare ------------------------------------------------------------------------------

/**
 * One developer in the compare view. For a client, someone no longer listed shows only as
 * that: their place and `listed: false`, with everything else empty.
 */
export type CompareColumn = {
  profileId: string
  /** The developer's place on the shortlist, from 1. */
  position: number
  tier: Tier | null
  /** Still listed in a tier the client wants. */
  listed: boolean
  rate: Money | null
  availability: { hoursPerWeek: number; from: string } | null
  /** Overlap with the client team's working hours, or null when either is not known. */
  overlapMinutes: number | null
  /** Test and badge scores, with the evidence they come from. */
  scores: { evidenceId: string; label: string; score: number }[]
  reasons: Reason[]
  gaps: Gap[]
  /** The "why they fit" note, once staff have checked it, and whether Scout drafted it. */
  note: (NoteDraft & { scoutDrafted: boolean }) | null
}

/** A column for a client that shows only that this person is no longer listed. */
const unlisted = (profileId: string, index: number): CompareColumn => ({
  profileId,
  position: index + 1,
  tier: null,
  listed: false,
  rate: null,
  availability: null,
  overlapMinutes: null,
  scores: [],
  reasons: [],
  gaps: [],
  note: null,
})

/**
 * Up to four shortlisted developers side by side (spec §09): tier, scores, rate, overlap,
 * availability, and the reasons and gaps against the brief, worked out from each profile as
 * it is now. The client sees it once the shortlist is sent, and staff see it while building
 * it. A note shows only once staff have checked it. A client sees nothing more of someone who
 * is no longer listed, such as a developer whose listing was paused after the shortlist went
 * out.
 */
export function compareProfiles(
  brief: Brief,
  shortlist: Shortlist,
  profileIds: readonly string[],
  profiles: readonly unknown[],
  viewer: MatchingActor,
): RuleResult<CompareColumn[]> {
  const read = readBrief(brief)
  if (read === null) return fail('brief', 'The brief could not be read.')
  if (!shortlistReads(shortlist, read.id)) {
    return fail('shortlist', 'The shortlist could not be read.')
  }
  if (!isRecord(viewer)) return fail('viewer', 'Compare is for the client and NXGP staff.')
  if (viewer.role === 'client') {
    if (!isId('usr', viewer.userId) || viewer.orgId !== read.buyerOrgId) {
      return fail('viewer', 'Only the client who sent the brief can see its shortlist.')
    }
    if (shortlist.sentAt === null) return fail('shortlist', 'The shortlist has not been sent yet.')
  } else if (viewer.role !== 'staff' || !isId('usr', viewer.userId)) {
    return fail('viewer', 'Compare is for the client and NXGP staff.')
  }
  if (!Array.isArray(profileIds) || profileIds.length < 2 || profileIds.length > MAX_COMPARE) {
    return fail('profileIds', `Pick 2 to ${MAX_COMPARE} people to compare.`)
  }
  if (new Set(profileIds).size !== profileIds.length) {
    return fail('profileIds', 'Each person can be picked once.')
  }
  if (!Array.isArray(profiles)) return fail('profiles', 'The profiles could not be read.')

  const columns: CompareColumn[] = []
  const problems: Problem[] = []
  profileIds.forEach((profileId, i) => {
    const position = shortlist.entries.findIndex((entry) => entry.profileId === profileId)
    if (position === -1) {
      problems.push({ field: `profileIds[${i}]`, message: 'This person is not on the shortlist.' })
      return
    }
    const entry = shortlist.entries[position] as ShortlistEntry
    const rows = (profiles as unknown[]).filter(
      (value) => isRecord(value) && value.profileId === profileId,
    )
    const profile = rows.length === 1 ? readProfile(rows[0]) : null
    if (profile === null || profile.userId !== entry.userId) {
      // A client still sees the place, as someone no longer listed; staff need to fix the row.
      if (viewer.role === 'client') columns.push(unlisted(profileId, position))
      else problems.push({ field: `profileIds[${i}]`, message: 'The profile could not be read.' })
      return
    }
    const match = assess(read.requirements, profile)
    const { teamHours } = read.requirements
    const note = entry.note
    const listed =
      profile.published &&
      profile.inMatching &&
      isIn(MATCHABLE_TIERS, profile.tier) &&
      (read.requirements.tiers === null || read.requirements.tiers.includes(profile.tier))
    if (!listed && viewer.role === 'client') {
      columns.push(unlisted(profileId, position))
      return
    }
    columns.push({
      profileId,
      position: position + 1,
      tier: profile.tier,
      listed,
      rate: profile.rate,
      availability: profile.availability,
      overlapMinutes:
        teamHours === null || profile.workingHours === null
          ? null
          : overlapMinutes(teamHours, profile.workingHours),
      scores: profile.evidence
        .filter((item) => item.kind === 'credential' && item.score !== null)
        .map((item) => ({ evidenceId: item.id, label: item.label, score: item.score as number })),
      reasons: match.excluded === null ? match.reasons : [],
      gaps: match.excluded === null ? match.gaps : [],
      note:
        note === null || note.checkedBy === null || checkNote(note, profile).length > 0
          ? null
          : { ...copyNote(note), scoutDrafted: note.scoutDrafted },
    })
  })
  if (problems.length > 0) return { ok: false, problems }
  return { ok: true, value: columns }
}
