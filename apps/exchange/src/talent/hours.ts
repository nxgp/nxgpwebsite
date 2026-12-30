import 'server-only'
import { overlapMinutes, type WorkingHours } from '../lib/matching/rules'

const DAY = 24 * 60

/** The client's working day, in their own zone. */
export const CLIENT_DAY: WorkingHours = { start: 9 * 60, end: 17 * 60 }

/** Minutes a zone is ahead of UTC at `at`, so daylight saving is right for that date. */
export function offsetMinutes(timeZone: string, at: Date): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(at)
    .find((part) => part.type === 'timeZoneName')?.value
  const match = name?.match(/([+-])(\d{2}):(\d{2})/)
  if (!match) return 0 // "GMT" on its own
  const minutes = Number(match[2]) * 60 + Number(match[3])
  return match[1] === '-' ? -minutes : minutes
}

/** Local working hours as UTC minutes after midnight; `end` before `start` runs past midnight. */
export function toUtc(hours: WorkingHours, timeZone: string, at: Date): WorkingHours {
  const offset = offsetMinutes(timeZone, at)
  const wrap = (minutes: number) => (((minutes - offset) % DAY) + DAY) % DAY
  return { start: wrap(hours.start), end: wrap(hours.end) }
}

/** Minutes a developer's day shares with a 09:00-17:00 day in the client's zone. */
export function sharedMinutes(
  developer: { localHours: WorkingHours; timeZone: string },
  clientZone: string,
  now: Date,
): number {
  return overlapMinutes(toUtc(developer.localHours, developer.timeZone, now), toUtc(CLIENT_DAY, clientZone, now))
}
