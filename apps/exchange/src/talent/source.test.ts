import { describe, expect, it } from 'vitest'
import { NOW, query, sampleProfile } from './fixtures'
import { SAMPLE_PROFILES } from './sample-data'
import { isListed } from './search'
import { createSampleSource, getTalentSource, nextStep } from './source'
import { SKILLS, TRACKS } from './types'

const everyone = async (now = NOW) => (await getTalentSource().search(query(), now)).matches.map((m) => m.profile)

describe('sample data', () => {
  it('lists 12 profiles with unique ids and names, over every track and both tiers', async () => {
    const profiles = await everyone()
    expect(profiles).toHaveLength(12)
    expect(SAMPLE_PROFILES.every((p) => isListed({ ...p, availability: { hoursPerWeek: 1, from: '' } }))).toBe(true)
    expect(new Set(profiles.map((p) => p.id)).size).toBe(12)
    expect(new Set(profiles.map((p) => p.name)).size).toBe(12)
    expect(new Set(profiles.map((p) => p.track)).size).toBe(TRACKS.length)
    expect(new Set(profiles.map((p) => p.tier))).toEqual(new Set(['certified', 'core']))
  })

  it('has at least two skills that one person holds verified and another only mentions', async () => {
    const profiles = await everyone()
    const both = SKILLS.filter(({ id }) => {
      const held = profiles.flatMap((p) => p.skills.filter((s) => s.id === id))
      return held.some((s) => s.evidence !== null) && held.some((s) => s.evidence === null)
    })
    expect(both.length).toBeGreaterThanOrEqual(2)
  })

  it('can answer the demo search: a healthcare React Native and Expo developer first', async () => {
    const q =
      'We need a lead React Native engineer with 6 years in healthcare, mornings on US time, max $95 per hour'
    const { matches } = await getTalentSource().search(query({ q }), NOW)
    expect(matches[0].profile.headline).toMatch(/healthcare/)
    expect(matches[0].profile.skills.map((s) => s.id)).toEqual(expect.arrayContaining(['react-native', 'expo']))
    expect(matches.every((m) => m.profile.skills.some((s) => s.id === 'react-native'))).toBe(true)
  })

  it('gives every profile a city', async () => {
    expect((await everyone()).every((p) => p.location.length > 0)).toBe(true)
  })

  it('resolves start dates against now', async () => {
    const source = createSampleSource([sampleProfile('x', { availability: { hoursPerWeek: 10, inDays: 20 } })])
    const from = async (now: Date) => (await source.search(query(), now)).matches[0].profile.availability.from
    expect(await from(NOW)).toBe('2026-02-04')
    expect(await from(new Date('2027-07-01T00:00:00Z'))).toBe('2027-07-21')
  })
})

describe('next step from an empty list', () => {
  const source = createSampleSource([sampleProfile('x', { headline: 'healthcare', track: 'mobile' })])
  const step = (patch: Parameters<typeof query>[0]) => nextStep(source, query(patch), NOW)

  it('clears the filters when they are what hides everyone', async () => {
    expect(await step({ q: 'healthcare', tracks: ['qa'] })).toEqual({
      label: 'Clear filters',
      query: query({ q: 'healthcare' }),
    })
  })

  it('clears the search when the filters alone would show somebody', async () => {
    expect(await step({ q: 'blockchain', tracks: ['mobile'] })).toEqual({
      label: 'Clear search',
      query: query({ tracks: ['mobile'] }),
      notFound: ['blockchain'],
    })
  })

  it('otherwise shows everyone', async () => {
    for (const patch of [{ q: 'blockchain' }, { q: 'blockchain', tracks: ['qa' as const] }]) {
      expect(await step(patch)).toEqual({ label: 'Show all developers', query: query(), notFound: ['blockchain'] })
    }
  })

  it('names the words no profile has, but not when the filters are the cause', async () => {
    expect((await step({ q: 'cobol fortran', tracks: ['mobile'] })).notFound).toEqual(['cobol', 'fortran'])
    expect((await step({ q: 'healthcare', tracks: ['qa'] })).notFound).toBeUndefined()
  })
})
