import 'server-only'
import { EMPTY_QUERY, canClear, clearFilters } from './query'
import { SAMPLE_PROFILES, type SampleProfile } from './sample-data'
import { SAMPLE_DETAILS, type SampleCredential, type SampleDetail } from './sample-details'
import { dayFrom, isListed, parseKeywords, searchTalent } from './search'
import type { ProfileCredential, TalentProfile, TalentQuery, TalentSource } from './types'

/** Twelve calendar months on; Feb 29 goes to Feb 28. */
function yearAfter(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year + 1, month, 0)).getUTCDate()
  return new Date(Date.UTC(year + 1, month - 1, Math.min(day, lastDay))).toISOString().slice(0, 10)
}

function resolveCredential({ issuedDaysAgo, ...credential }: SampleCredential, now: Date): ProfileCredential {
  const issuedAt = dayFrom(now, -issuedDaysAgo)
  return { ...credential, issuedAt, expiresAt: yearAfter(issuedAt) }
}

/**
 * Only live evidence counts. A credential expires on its expiry day; a verified skill left with
 * no live assessment is only mentioned, and a tool badge with no live badge credential is gone.
 * The list must apply this same rule when the database source arrives (follow-up on NXGP-36).
 */
export function applyLiveEvidence(
  profile: TalentProfile,
  credentials: ProfileCredential[],
  today: string,
): { profile: TalentProfile; credentials: ProfileCredential[] } {
  const live = credentials.filter((c) => c.expiresAt > today)
  const assessed = new Set(live.filter((c) => c.kind === 'assessment').map((c) => c.title))
  const badged = new Set(live.filter((c) => c.kind === 'badge').map((c) => c.badge))
  return {
    profile: {
      ...profile,
      skills: profile.skills.map((s) => (s.evidence === null || assessed.has(s.evidence) ? s : { ...s, evidence: null })),
      toolBadges: profile.toolBadges.filter((id) => badged.has(id)),
    },
    credentials: live,
  }
}

/** A source over a list of sample profiles. Their dates are resolved against `now`. */
export function createSampleSource(
  profiles: readonly SampleProfile[],
  details: Readonly<Record<string, SampleDetail>> = SAMPLE_DETAILS,
): TalentSource {
  const resolve = ({ availability, ...profile }: SampleProfile, now: Date): TalentProfile => ({
    ...profile,
    availability: { hoursPerWeek: availability.hoursPerWeek, from: dayFrom(now, availability.inDays) },
  })
  return {
    async search(query, now) {
      return searchTalent(
        profiles.map((p) => resolve(p, now)),
        query,
        now,
      )
    },
    async profile(handle, now) {
      const found = profiles.find((p) => p.handle === handle)
      if (!found) return null
      const profile = resolve(found, now)
      if (!isListed(profile)) return null
      const detail = details[profile.handle]
      const credentials = (detail?.credentials ?? []).map((c) => resolveCredential(c, now))
      return {
        ...applyLiveEvidence(profile, credentials, dayFrom(now)),
        work: detail?.work ?? [],
        otherCredentials: detail?.otherCredentials ?? [],
      }
    },
  }
}

/** The one place to swap the sample list for the database. */
export function getTalentSource(): TalentSource {
  return createSampleSource(SAMPLE_PROFILES)
}

export type NextStep = {
  label: string
  query: TalentQuery
  /** Searched words that no listed profile has, whatever the filters. */
  notFound?: string[]
}

/**
 * The one way on from an empty list: the smallest change that shows somebody. It is checked
 * against the source, so the link never leads to another empty list.
 */
export async function nextStep(source: TalentSource, query: TalentQuery, now: Date): Promise<NextStep> {
  const shows = async (next: TalentQuery) => (await source.search(next, now)).total > 0
  const { terms, rest } = parseKeywords(query.q)
  const unknown = !terms.length && rest.length > 0 && !(await shows({ ...EMPTY_QUERY, q: query.q }))
  const notFound = unknown ? rest : undefined
  if (canClear(query)) {
    const cleared = clearFilters(query)
    if (await shows(cleared)) return { label: 'Clear filters', query: cleared, notFound }
    const unsearched = { ...query, q: '' }
    if (query.q && (await shows(unsearched))) return { label: 'Clear search', query: unsearched, notFound }
  }
  return { label: 'Show all developers', query: EMPTY_QUERY, notFound }
}
