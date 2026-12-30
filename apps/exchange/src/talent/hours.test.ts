import { describe, expect, it } from 'vitest'
import { offsetMinutes, sharedMinutes, toUtc } from './hours'

const january = new Date('2026-01-15T12:00:00Z')
const july = new Date('2026-07-15T12:00:00Z')
const nineToFive = { start: 9 * 60, end: 17 * 60 }

describe('working hours', () => {
  it('uses the offset for the date, so daylight saving is right', () => {
    expect(offsetMinutes('America/New_York', january)).toBe(-300)
    expect(offsetMinutes('America/New_York', july)).toBe(-240)
    expect(offsetMinutes('Europe/London', january)).toBe(0)
    expect(toUtc(nineToFive, 'America/New_York', january)).toEqual({ start: 840, end: 1320 })
    expect(toUtc(nineToFive, 'America/New_York', july)).toEqual({ start: 780, end: 1260 })
  })

  it('shifts overlap when only one side changes its clocks', () => {
    const developer = { localHours: nineToFive, timeZone: 'Asia/Kolkata' }
    // 03:30-11:30 UTC against London's 09:00-17:00 in winter and 08:00-16:00 UTC in summer.
    expect(sharedMinutes(developer, 'Europe/London', january)).toBe(150)
    expect(sharedMinutes(developer, 'Europe/London', july)).toBe(210)
  })

  it('handles half-hour zones', () => {
    expect(offsetMinutes('Asia/Kolkata', january)).toBe(330)
    expect(offsetMinutes('Australia/Adelaide', january)).toBe(630)
  })

  it('handles a window that runs past midnight, locally or in UTC', () => {
    // Manila 17:00-01:00 is 09:00-17:00 UTC.
    const manila = { localHours: { start: 17 * 60, end: 60 }, timeZone: 'Asia/Manila' }
    expect(toUtc(manila.localHours, manila.timeZone, january)).toEqual({ start: 540, end: 1020 })
    expect(sharedMinutes(manila, 'Europe/London', january)).toBe(480)
    // Sydney's day starts the evening before in UTC.
    const sydney = { localHours: nineToFive, timeZone: 'Australia/Sydney' }
    expect(toUtc(sydney.localHours, sydney.timeZone, january)).toEqual({ start: 1320, end: 360 })
    expect(sharedMinutes(sydney, 'Australia/Sydney', january)).toBe(480)
    // Los Angeles 17:00-01:00 UTC meets Sydney 22:00-06:00 UTC for three hours.
    expect(sharedMinutes(sydney, 'America/Los_Angeles', january)).toBe(180)
  })
})
