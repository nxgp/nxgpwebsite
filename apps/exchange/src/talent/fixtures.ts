// Profiles and queries for the talent tests.
import { EMPTY_QUERY } from './query'
import type { SampleProfile } from './sample-data'
import type { TalentProfile, TalentQuery } from './types'

export const NOW = new Date('2026-01-15T12:00:00Z')

export const query = (patch: Partial<TalentQuery> = {}): TalentQuery => ({ ...EMPTY_QUERY, ...patch })

export function profile(id: string, patch: Partial<TalentProfile> = {}): TalentProfile {
  return {
    id,
    handle: `person-${id}`,
    name: `Person ${id}`,
    headline: 'Builds software',
    tier: 'certified',
    published: true,
    inMatching: true,
    track: 'full-stack',
    skills: [],
    toolBadges: [],
    credentials: [],
    rate: { cents: 10000, currency: 'USD' },
    availability: { hoursPerWeek: 30, from: '2026-01-15' },
    timeZone: 'America/New_York',
    location: 'Springfield',
    localHours: { start: 540, end: 1020 },
    ...patch,
  }
}

export function sampleProfile(id: string, patch: Partial<SampleProfile> = {}): SampleProfile {
  return { ...profile(id), availability: { hoursPerWeek: 30, inDays: 0 }, ...patch }
}
