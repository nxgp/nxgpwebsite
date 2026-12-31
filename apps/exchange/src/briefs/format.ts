import type { Money } from '../lib/matching/rules'
import type { BriefMode } from './types'

/** The calendar day of `date` where the person is, as `YYYY-MM-DD`. */
export function localDay(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

const dayFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })

/** `2030-03-04` as "March 4, 2030". */
export function formatDay(day: string): string {
  return dayFormat.format(new Date(`${day}T00:00:00Z`))
}

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

export function formatBudget({ min, max }: { min: Money; max: Money }): string {
  const low = dollars.format(min.cents / 100)
  return min.cents === max.cents ? `${low} per hour` : `${low} to ${dollars.format(max.cents / 100)} per hour`
}

export const MODE_CHOICES: ReadonlyArray<{ value: BriefMode; title: string; description: string }> = [
  { value: 'self', title: "I'll pick people myself", description: 'You choose who to talk to.' },
  { value: 'shortlist', title: 'Get a shortlist from NXGP', description: 'NXGP suggests people and you choose.' },
  { value: 'managed', title: 'Have NXGP run it', description: 'You ask NXGP to staff and manage the project.' },
]
