import { describe, expect, it } from 'vitest'
import { MATCHABLE_TIERS } from '../lib/matching/rules'
import {
  activeFilterCount,
  canClear,
  clearFilters,
  EMPTY_QUERY,
  hasRateError,
  MAX_SEARCH_LENGTH,
  nextQuery,
  parseQuery,
  parseRate,
  rateFormatMessage,
  talentPath,
  toggle,
  toSearchParams,
  withDrafts,
} from './query'
import { query } from './fixtures'
import { LISTED_TIERS, SKILLS, type TalentQuery } from './types'

const raw = (search: string) => {
  const params = new URLSearchParams(search)
  return Object.fromEntries([...new Set(params.keys())].map((k) => [k, params.getAll(k)]))
}

const full: TalentQuery = query({
  q: 'react native',
  tracks: ['full-stack', 'mobile'],
  skills: ['react', 'expo'],
  tiers: ['core'],
  badges: ['cursor'],
  available: '2w',
  tz: 'Europe/London',
  overlap: 4,
  min: 60,
  max: 120,
  sort: 'soonest',
})

describe('URL state', () => {
  it('reads back exactly what it writes', () => {
    expect(parseQuery(raw(toSearchParams(full).toString()))).toEqual(full)
  })

  it('leaves defaults out', () => {
    expect(talentPath(EMPTY_QUERY)).toBe('/talent')
    expect(talentPath(query({ tz: 'America/New_York', sort: 'best', q: '' }))).toBe('/talent')
  })

  it('takes /talent?q= from another page', () => {
    expect(parseQuery({ q: '  React Native  ' }).q).toBe('React Native')
  })

  it('ignores unknown and invalid values', () => {
    const parsed = parseQuery(
      raw('track=nope&skill=cobol&tier=verified&badge=x&available=later&tz=Mars/Base&overlap=3&min=abc&max=-4&sort=rated&x=1'),
    )
    expect(parsed).toEqual(EMPTY_QUERY)
  })

  it('keeps the known values of a repeated param, once each, in one order', () => {
    expect(parseQuery(raw('skill=expo&skill=nope&skill=react&skill=expo')).skills).toEqual(['react', 'expo'])
  })

  it('takes the first of a repeated single value, and caps the search length', () => {
    expect(parseQuery({ sort: ['soonest', 'best'] }).sort).toBe('soonest')
    expect(parseQuery({ q: 'a'.repeat(1000) }).q).toHaveLength(MAX_SEARCH_LENGTH)
  })

  it('lists the same tiers as the matching rules', () => {
    expect(LISTED_TIERS.map((t) => t.id)).toEqual([...MATCHABLE_TIERS])
  })

  it('says when an old rate still applies under one that does not read', () => {
    expect(rateFormatMessage(90)).toBe('Use whole dollars, such as 80. Still using 90.')
    expect(rateFormatMessage(null)).toBe('Use whole dollars, such as 80.')
  })

  it('reads a typed rate, with or without "$"', () => {
    expect(parseRate(' $90 ')).toBe(90)
    expect(parseRate('')).toBeNull()
    expect(parseRate('90.5')).toBe('invalid')
    expect(parseRate('ninety')).toBe('invalid')
  })
})

describe('form to URL', () => {
  it('makes no history entry when nothing changes', () => {
    const current = query({ min: 60, q: 'react' })
    expect(nextQuery(current, {}, {})).toBeNull()
    expect(nextQuery(current, {}, { min: '60', q: ' react ' })).toBeNull()
    expect(nextQuery(current, {}, { min: '$60' })).toBeNull()
  })

  it('carries an unsubmitted search and rate along with another control', () => {
    const next = nextQuery(EMPTY_QUERY, { sort: 'soonest' }, { q: 'expo', max: '100' })
    expect(next).toEqual(query({ q: 'expo', max: 100, sort: 'soonest' }))
  })

  it('keeps the applied rate when the typed one does not read, and clears it when emptied', () => {
    expect(withDrafts(query({ max: 90 }), { max: 'lots' }).max).toBe(90)
    expect(withDrafts(query({ max: 90 }), { max: '' }).max).toBeNull()
  })

  it('keeps each fast change when built on the previous one', () => {
    let current = EMPTY_QUERY
    current = nextQuery(current, { skills: toggle(SKILLS, current.skills, 'expo', true) }, {})!
    current = nextQuery(current, { skills: toggle(SKILLS, current.skills, 'react', true) }, {})!
    expect(current.skills).toEqual(['react', 'expo'])
    expect(toggle(SKILLS, current.skills, 'react', false)).toEqual(['expo'])
  })

  it('writes repeated params for several choices', () => {
    expect(talentPath(query({ skills: ['react', 'expo'] }))).toBe('/talent?skill=react&skill=expo')
  })
})

describe('filters', () => {
  it('counts what is set; the time zone alone is not a filter', () => {
    expect(activeFilterCount(query({ tz: 'Europe/London', q: 'x', sort: 'soonest' }))).toBe(0)
    expect(activeFilterCount(full)).toBe(2 + 2 + 1 + 1 + 1 + 1 + 1)
  })

  it('does not count a rate that is not applied, but can still clear it', () => {
    const wrong = query({ min: 100, max: 90 })
    expect(activeFilterCount(wrong)).toBe(0)
    expect(canClear(wrong)).toBe(true)
    expect(clearFilters(wrong)).toEqual(query())
    expect(canClear(query({ tz: 'Europe/London', q: 'x' }))).toBe(false)
  })

  it('clears every filter and keeps the search and sort', () => {
    expect(clearFilters(full)).toEqual(query({ q: 'react native', sort: 'soonest' }))
  })

  it('flags a minimum above the maximum', () => {
    expect(hasRateError(query({ min: 100, max: 90 }))).toBe(true)
    expect(hasRateError(query({ min: 90, max: 90 }))).toBe(false)
    expect(hasRateError(query({ min: 100 }))).toBe(false)
  })
})
