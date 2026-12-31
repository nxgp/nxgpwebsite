import { describe, expect, it } from 'vitest'
import { NOW, query } from './fixtures'
import { parseKeywords, PHRASES, searchNotes } from './search'
import { getTalentSource, nextStep } from './source'
import { readDetails } from './unapplied'

describe('details the search does not apply', () => {
  const SHOWS = [
    '$90', 'under $100 an hour', '100 dollars', '90 usd', '$90-120/hr', 'max 95 per hour', '40h/week',
    '20 hours a week', '9am to 5pm', 'US hours', 'mornings', 'start on Monday', 'starting January',
    'from Jan 5', '5 May', 'next week', 'asap', 'available now', 'EST', 'Pacific time', 'US Eastern',
    'CET overlap', 'time zone', 'budget of 5k', 'in 2 weeks', 'part-time', 'May 2027', 'from March', 'UTC+2',
    'start on Jan 5th', 'available Jan 5th', 'available March 15th', 'within 2 weeks',
    'within 4 weeks', 'available in two weeks', 'available March', 'before March', 'after May 1',
    '9 to 5 Eastern', '9-5', '9 a.m. to 5 p.m.', '09:00 to 17:00',
    '4+ h overlap with Pacific', '40+ hrs a week', '24 hours a week', 'US time', 'ET', 'PT',
    'overlap with Pacific', 'Eastern overlap', 'New York time', 'London time', 'max 95', 'rate under 90',
    'rate 80-100', 'up to 100 an hour', 'USD 95', '$90k',
    'the 5th of March', 'in a couple of weeks', 'Monday to Friday', 'free on Fridays', 'max 95, US based',
    '9 am to 5 pm', 'in CST', 'CST hours', 'in MST', 'overlap with New York', 'starting early February',
    'starting at the beginning of January', 'same time zone', 'in a similar time zone',
    'East Coast hours', 'West Coast time', 'on East Coast time', 'overlap with the East Coast',
    'immediate start', 'in the next 2 weeks', 'within the next two weeks', '3 days a week', 'fulltime',
    'start right away', 'end of month', 'in the new year', 'starting the 15th', 'start 1/15',
    'no more than 95', '100 max', '70 euros an hour', '40h',
    'available right now', 'as soon as possible', 'during US business hours', 'who overlaps with US hours',
    'overlapping US hours', 'able to start immediately', 'ready to start now', 'from 9 am till 5 pm',
    'EST timezone preferred', 'who overlaps with New York', 'flexible hours', 'weekdays', 'weeknights', 'nights',
    'Mon-Fri', 'start right now', 'a few hours a week', '90 hourly', 'rate between 80 and 100', '100 or less',
    'max 95 please', 'under 90 ideally',
  ]
  const QUIET = [
    '', 'React Native developer', '10 years experience', '5+ yrs', '10yrs', 'Node 18', 'US-based developer',
    'Eastern Europe', 'a developer who may join us', 'Pacific Northwest clinic', 'help center',
    '3 months contract', 'senior developer', 'team of 5', 'real time dashboards', '24/7 support',
    'billing', 'it runs now', '24 hour monitoring', 'march of progress', 'Jan Kowalski', 'S3 and EC2',
    'monday.com integration', 'payroll app for hourly employees', 'Black Friday ecommerce traffic',
    'app for tracking hours', 'Series A startup, raised $5M', 'a morning briefing app',
    'timezone conversion library', 'company est. 2010', 'April Johnson', '24 hour support line',
    'under 200 ms latency', 'max 500 users', 'under 10 people', 'team of 5 to 9', '2 weeks of work',
    'React 19', 'Python 3', 'Central bank', 'march through a backlog',
    'East Coast', 'add time zone support to our calendar', 'fix time zone issues in our app',
    'office hours booking app', 'business hours widget', 'working hours calculator',
    'full time series analysis', 'PT clinic', 'this year we are building a mobile app',
    'rated highly, a rockstar', 'nightly builds', 'right now we are hiring',
    'max 5 React developers', 'team of 5 or less', 'max 90 nodes',
  ]

  const source = getTalentSource()
  const found = async (q: string) => (await source.search(query({ q }), NOW)).matches.map((m) => m.profile.id).sort()
  const NOTE = expect.stringContaining("aren't applied yet")

  it.each(SHOWS)('"%s" after a role shows everyone, with the note and nothing reported missing', async (phrase) => {
    const q = `senior developer, ${phrase}`
    expect(searchNotes(q)).toContainEqual(NOTE)
    expect(parseKeywords(q)).toEqual({ terms: [], rest: [], nothingSpecific: true })
    expect(await found(q)).toEqual(await found(''))
    expect((await nextStep(source, query({ q }), NOW)).notFound).toBeUndefined()
  })

  it.each(SHOWS)('"%s" after a skill shows exactly the people with it', async (phrase) => {
    const q = `React Native developer, ${phrase}`
    expect(searchNotes(q)).toEqual([NOTE])
    expect(await found(q)).toEqual(await found('React Native'))
    expect(await found(q)).toHaveLength(3)
  })

  it.each(QUIET)('gives no note for "%s"', (q) => {
    expect(readDetails(q).found).toBe(false)
    expect(searchNotes(q)).not.toContainEqual(NOTE)
  })

  it.each(['max 95 React Native', 'under 90 React', 'max 95 k8s', 'under 120 full-stack'])(
    'reads the price in "%s" and keeps the skill',
    (q) => {
      expect(readDetails(q).found).toBe(true)
      expect(parseKeywords(q)).toMatchObject({ terms: [expect.anything()], rest: [] })
    },
  )

  it('never takes a skill, badge or track out of the search', () => {
    for (const { tokens, term } of PHRASES) {
      const phrase = tokens.join(' ')
      expect(readDetails(phrase), phrase).toEqual({ found: false, rest: phrase })
      expect(parseKeywords(`${phrase}, 9-5 CST, under $90, from Jan 5`).terms, phrase).toEqual([term])
    }
  })

  it('leaves a break where it removes something, so words can’t join across it', () => {
    expect(readDetails('React $90 Native').rest).toBe('react \n native')
    expect(parseKeywords('React $90 Native').terms).toEqual([{ kind: 'skill', id: 'react' }])
  })
})
