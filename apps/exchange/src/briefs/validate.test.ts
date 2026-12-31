import { describe, expect, it } from 'vitest'
import { MAX_SKILLS as RULES_MAX_SKILLS, validateRequirements } from '../lib/matching/rules'
import { formatBudget, formatDay, localDay } from './format'
import type { BriefValues, FieldName } from './types'
import {
  MAX_COMPLIANCE_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_HOURLY_USD,
  MAX_HOURS_PER_WEEK,
  MAX_SKILLS,
  parseSkills,
  validateBrief,
} from './validate'

const today = '2030-03-10'

const good: BriefValues = {
  description: 'A developer for our booking app.',
  mustHave: 'React Native, C++',
  niceToHave: 'GraphQL',
  startDate: '2030-04-01',
  hours: '25',
  budgetMin: '40',
  budgetMax: '55',
  compliance: '',
  mode: 'self',
}

const errorsFor = (change: Partial<BriefValues>) => {
  const result = validateBrief({ ...good, ...change }, today)
  return result.ok ? {} : result.errors
}
const draftFor = (change: Partial<BriefValues> = {}) => {
  const result = validateBrief({ ...good, ...change }, today)
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.draft
}
const list = (n: number, prefix = 'skill') => Array.from({ length: n }, (_, i) => `${prefix} ${i}`).join(', ')

describe('validateBrief', () => {
  it('reads a full brief', () => {
    expect(draftFor({ description: '  Line one\nLine two  ', compliance: ' Data stays in Canada ' })).toEqual({
      description: 'Line one\nLine two',
      mustHave: ['React Native', 'C++'],
      niceToHave: ['GraphQL'],
      startBy: '2030-04-01',
      hoursPerWeek: 25,
      budget: { min: { cents: 4000, currency: 'USD' }, max: { cents: 5500, currency: 'USD' } },
      compliance: 'Data stays in Canada',
      mode: 'self',
    })
  })

  it('reads blank optional answers as none', () => {
    const draft = draftFor({ niceToHave: '', budgetMin: '', budgetMax: ' ', compliance: '  ' })
    expect(draft.niceToHave).toEqual([])
    expect(draft.budget).toBeNull()
    expect(draft.compliance).toBeNull()
  })

  it('reports every required field on a blank form, and nothing optional', () => {
    const blank = Object.fromEntries(Object.keys(good).map((key) => [key, ''])) as BriefValues
    const result = validateBrief(blank, today)
    expect(result.ok).toBe(false)
    expect(Object.keys(result.ok ? {} : result.errors).sort()).toEqual(
      (['description', 'hours', 'mode', 'mustHave', 'startDate'] satisfies FieldName[]).sort(),
    )
  })

  it.each([
    ['description', MAX_DESCRIPTION_LENGTH],
    ['compliance', MAX_COMPLIANCE_LENGTH],
  ] as const)('limits the length of %s', (field, max) => {
    expect(errorsFor({ [field]: 'a'.repeat(max) })).toEqual({})
    expect(errorsFor({ [field]: 'a'.repeat(max + 1) })[field]).toContain(String(max))
  })

  it('trims skills, drops empty items and ignores repeats whatever their case', () => {
    expect(parseSkills(' React Native ,, react native, C++ , ')).toEqual(['React Native', 'C++'])
  })

  it('needs a must-have skill, not just commas', () => {
    expect(errorsFor({ mustHave: ' , ,' }).mustHave).toBeDefined()
  })

  it('limits each skill to 60 characters, in both lists', () => {
    expect(errorsFor({ mustHave: 'a'.repeat(60), niceToHave: 'b'.repeat(60) })).toEqual({})
    expect(errorsFor({ mustHave: 'a'.repeat(61) }).mustHave).toContain('60')
    expect(errorsFor({ niceToHave: 'b'.repeat(61) }).niceToHave).toContain('60')
  })

  it('puts a skill that is in both lists on nice to have', () => {
    const errors = errorsFor({ mustHave: 'SQL', niceToHave: 'sql' })
    expect(errors.niceToHave).toContain('"sql"')
    expect(errors.mustHave).toBeUndefined()
  })

  it('limits the skills in all', () => {
    expect(errorsFor({ mustHave: list(MAX_SKILLS), niceToHave: '' })).toEqual({})
    expect(errorsFor({ mustHave: list(MAX_SKILLS + 1), niceToHave: '' }).mustHave).toBeDefined()
    expect(errorsFor({ mustHave: list(MAX_SKILLS - 1), niceToHave: 'one' })).toEqual({})
    expect(errorsFor({ mustHave: list(MAX_SKILLS), niceToHave: 'one' }).niceToHave).toContain('in all')
  })

  it.each(['', '2030-4-1', '2030-02-30', '2031-02-29', '12030-04-01', 'soon'])('rejects the date "%s"', (value) => {
    expect(errorsFor({ startDate: value }).startDate).toContain('full start date')
  })

  it('takes today up to two years ahead', () => {
    expect(errorsFor({ startDate: today })).toEqual({})
    expect(errorsFor({ startDate: '2030-03-09' }).startDate).toContain('today or later')
    expect(errorsFor({ startDate: '2032-03-10' })).toEqual({})
    expect(errorsFor({ startDate: '2032-03-11' }).startDate).toContain('within 2 years')
  })

  it.each(['1', '80', ' 30 '])('takes "%s" hours', (hours) => {
    expect(errorsFor({ hours })).toEqual({})
  })

  it.each(['', '0', '81', '2.5', '-1', '1e1', 'ten'])('rejects "%s" hours', (hours) => {
    expect(errorsFor({ hours }).hours).toBeDefined()
  })

  it('asks for the other budget when only one is filled in', () => {
    expect(errorsFor({ budgetMin: '40', budgetMax: '' })).toEqual({ budgetMax: expect.any(String) })
    expect(errorsFor({ budgetMin: '', budgetMax: '40' })).toEqual({ budgetMin: expect.any(String) })
  })

  it.each(['0', '-5', '4.5', '$40', 'lots', String(MAX_HOURLY_USD + 1)])('rejects a budget of "%s"', (amount) => {
    expect(errorsFor({ budgetMin: amount, budgetMax: String(MAX_HOURLY_USD) }).budgetMin).toBeDefined()
    expect(errorsFor({ budgetMin: '1', budgetMax: amount }).budgetMax).toBeDefined()
  })

  it('takes the budget boundaries and needs highest to be at least lowest', () => {
    expect(errorsFor({ budgetMin: '1', budgetMax: String(MAX_HOURLY_USD) })).toEqual({})
    expect(errorsFor({ budgetMin: '40', budgetMax: '40' })).toEqual({})
    expect(errorsFor({ budgetMin: '40', budgetMax: '39' })).toEqual({ budgetMax: expect.any(String) })
  })

  it('needs one of the three ways to go ahead', () => {
    for (const mode of ['self', 'shortlist', 'managed']) expect(errorsFor({ mode })).toEqual({})
    expect(errorsFor({ mode: 'other' }).mode).toBeDefined()
  })
})

describe('agreement with the matching rules', () => {
  const requirements = (change: Record<string, unknown>) => ({
    mustHave: [],
    niceToHave: [],
    tiers: null,
    hoursPerWeek: null,
    startBy: null,
    teamHours: null,
    minOverlapHours: null,
    maxRate: null,
    ...change,
  })

  it('has the same limits', () => {
    expect(MAX_SKILLS).toBe(RULES_MAX_SKILLS)
    for (const [hours, ok] of [
      [0, false],
      [1, true],
      [MAX_HOURS_PER_WEEK, true],
      [MAX_HOURS_PER_WEEK + 1, false],
    ] as const) {
      expect(validateRequirements(requirements({ hoursPerWeek: hours })).ok).toBe(ok)
    }
    expect(MAX_HOURS_PER_WEEK).toBe(80)
  })

  it.each([
    { hours: '1', startDate: today, budgetMax: '40' },
    { hours: '80', startDate: '2032-02-29', budgetMax: String(MAX_HOURLY_USD) },
  ])('accepts a draft with $hours hours from $startDate', (change) => {
    const draft = draftFor(change)
    const result = validateRequirements(
      requirements({
        hoursPerWeek: draft.hoursPerWeek,
        startBy: draft.startBy,
        maxRate: draft.budget?.max ?? null,
      }),
    )
    expect(result).toMatchObject({ ok: true })
  })
})

describe('format', () => {
  it('uses the local calendar day', () => {
    expect(localDay(new Date(2030, 0, 5, 0, 1))).toBe('2030-01-05')
    expect(localDay(new Date(2030, 11, 31, 23, 59))).toBe('2030-12-31')
  })

  it('writes days and budgets out', () => {
    expect(formatDay('2030-04-01')).toBe('April 1, 2030')
    const usd = (cents: number) => ({ cents, currency: 'USD' })
    expect(formatBudget({ min: usd(4000), max: usd(5500) })).toBe('$40 to $55 per hour')
    expect(formatBudget({ min: usd(4000), max: usd(4000) })).toBe('$40 per hour')
  })
})
