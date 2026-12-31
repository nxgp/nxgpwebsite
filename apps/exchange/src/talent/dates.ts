// US wording for the profile's dates and hours. Dates are YYYY-MM-DD, read as UTC.

const long = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const month = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })

const at = (date: string) => new Date(`${date}T00:00:00Z`)

/** "Sep 14, 2026" */
export const longDate = (date: string): string => long.format(at(date))

/** "Sep 2026" */
export const monthDate = (date: string): string => month.format(at(date))

/** Minutes after midnight as "5:00 PM". Midnight at either end of the day is "12:00 AM". */
export function clockText(minutes: number): string {
  const hour = Math.floor(minutes / 60) % 24
  const past = String(minutes % 60).padStart(2, '0')
  return `${hour % 12 || 12}:${past} ${hour < 12 ? 'AM' : 'PM'}`
}

/** An end before the start runs past midnight, and reads that way. */
export function workingHoursText({ start, end }: { start: number; end: number }, city: string): string {
  return `Works ${clockText(start)} to ${clockText(end)} in ${city}`
}
