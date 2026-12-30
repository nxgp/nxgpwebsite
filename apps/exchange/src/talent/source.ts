import 'server-only'
import { EMPTY_QUERY, canClear, clearFilters } from './query'
import { SAMPLE_PROFILES, type SampleProfile } from './sample-data'
import { dayFrom, parseKeywords, searchTalent } from './search'
import type { TalentProfile, TalentQuery, TalentSource } from './types'

/** A source over a list of sample profiles. Their start dates are resolved against `now`. */
export function createSampleSource(profiles: readonly SampleProfile[]): TalentSource {
  return {
    async search(query, now) {
      const resolved: TalentProfile[] = profiles.map(({ availability, ...profile }) => ({
        ...profile,
        availability: { hoursPerWeek: availability.hoursPerWeek, from: dayFrom(now, availability.inDays) },
      }))
      return searchTalent(resolved, query, now)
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
