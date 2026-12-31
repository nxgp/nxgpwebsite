import type { BriefDraft, BriefErrors, BriefMode, BriefValues } from './types'

// Pure checks for the brief form. The caller passes `today`, the person's local calendar day.

// Copies of the matching rules' limits, so the rules stay out of the client bundle. The tests
// check that they still agree.
export const MAX_SKILLS = 30
export const MAX_HOURS_PER_WEEK = 80

export const MAX_SKILL_LENGTH = 60
export const MAX_DESCRIPTION_LENGTH = 2000
export const MAX_COMPLIANCE_LENGTH = 1000
/** A guard against typing mistakes, in whole dollars per hour. */
export const MAX_HOURLY_USD = 10_000
/** Also a guard against typing mistakes, mostly in the year. */
export const MAX_YEARS_AHEAD = 2

const MODES: readonly BriefMode[] = ['self', 'shortlist', 'managed']
const DAY = /^\d{4}-\d{2}-\d{2}$/
const WHOLE = /^\d+$/

/** Splits on commas, trims, and drops empty items and repeats (ignoring case). */
export function parseSkills(text: string): string[] {
  const seen = new Map<string, string>()
  for (const item of text.split(',')) {
    const skill = item.trim()
    const key = skill.toLowerCase()
    if (skill && !seen.has(key)) seen.set(key, skill)
  }
  return [...seen.values()]
}

/** Whether `value` is a day that exists, written `YYYY-MM-DD`. */
function isRealDay(value: string): boolean {
  if (!DAY.test(value)) return false
  const ms = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(value)
}

function startDateError(value: string, today: string): string | undefined {
  if (!isRealDay(value)) return 'Enter a full start date, with day, month and year.'
  if (value < today) return 'Choose a start date of today or later.'
  const latest = `${Number(today.slice(0, 4)) + MAX_YEARS_AHEAD}${today.slice(4)}`
  if (value > latest) return `Choose a start date within ${MAX_YEARS_AHEAD} years. Check the year.`
  return undefined
}

function skillsError(skills: string[]): string | undefined {
  if (skills.some((skill) => skill.length > MAX_SKILL_LENGTH)) {
    return `Keep each skill or tool to ${MAX_SKILL_LENGTH} characters or fewer. Separate them with commas.`
  }
  if (skills.length > MAX_SKILLS) return `List ${MAX_SKILLS} skills and tools or fewer.`
  return undefined
}

/** A budget amount that was filled in, or the message saying how to fix it. */
function readAmount(text: string, name: string): number | string {
  const amount = Number(text)
  if (!WHOLE.test(text) || amount < 1) return `Enter the ${name} budget in whole dollars, such as 45.`
  if (amount > MAX_HOURLY_USD) return `Enter a ${name} budget of ${MAX_HOURLY_USD} dollars or less.`
  return amount
}

const usd = (dollars: number) => ({ cents: dollars * 100, currency: 'USD' })

export function validateBrief(
  values: BriefValues,
  today: string,
): { ok: true; draft: BriefDraft } | { ok: false; errors: BriefErrors } {
  const errors: BriefErrors = {}

  const description = values.description.trim()
  if (!description) errors.description = 'Describe who you need.'
  else if (description.length > MAX_DESCRIPTION_LENGTH) {
    errors.description = `Shorten the description to ${MAX_DESCRIPTION_LENGTH} characters or fewer.`
  }

  const mustHave = parseSkills(values.mustHave)
  const niceToHave = parseSkills(values.niceToHave)
  const mustError = mustHave.length === 0 ? 'List at least one must-have skill or tool.' : skillsError(mustHave)
  if (mustError) errors.mustHave = mustError
  const must = new Set(mustHave.map((skill) => skill.toLowerCase()))
  const both = niceToHave.find((skill) => must.has(skill.toLowerCase()))
  let niceError = skillsError(niceToHave)
  if (!niceError && both !== undefined) niceError = `Remove "${both}" from nice to have. It is already a must-have.`
  if (!niceError && !mustError && mustHave.length + niceToHave.length > MAX_SKILLS) {
    niceError = `List ${MAX_SKILLS} skills and tools or fewer in all, counting must-haves.`
  }
  if (niceError) errors.niceToHave = niceError

  const startBy = values.startDate
  const dateError = startDateError(startBy, today)
  if (dateError) errors.startDate = dateError

  const hoursText = values.hours.trim()
  const hoursPerWeek = Number(hoursText)
  if (!WHOLE.test(hoursText) || hoursPerWeek < 1 || hoursPerWeek > MAX_HOURS_PER_WEEK) {
    errors.hours = `Enter hours per week as a whole number from 1 to ${MAX_HOURS_PER_WEEK}.`
  }

  let budget: BriefDraft['budget'] = null
  const minText = values.budgetMin.trim()
  const maxText = values.budgetMax.trim()
  if (minText || maxText) {
    const min = minText ? readAmount(minText, 'lowest') : 'Enter the lowest budget too, or clear the highest.'
    const max = maxText ? readAmount(maxText, 'highest') : 'Enter the highest budget too, or clear the lowest.'
    if (typeof min === 'string') errors.budgetMin = min
    if (typeof max === 'string') errors.budgetMax = max
    if (typeof min === 'number' && typeof max === 'number') {
      if (max < min) errors.budgetMax = 'Enter a highest budget that is the same as the lowest or more.'
      else budget = { min: usd(min), max: usd(max) }
    }
  }

  const compliance = values.compliance.trim()
  if (compliance.length > MAX_COMPLIANCE_LENGTH) {
    errors.compliance = `Shorten the compliance needs to ${MAX_COMPLIANCE_LENGTH} characters or fewer.`
  }

  const mode = MODES.find((m) => m === values.mode)
  if (!mode) errors.mode = 'Choose how you want to go ahead.'

  if (!mode || Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    draft: {
      description,
      mustHave,
      niceToHave,
      startBy,
      hoursPerWeek,
      budget,
      compliance: compliance || null,
      mode,
    },
  }
}
