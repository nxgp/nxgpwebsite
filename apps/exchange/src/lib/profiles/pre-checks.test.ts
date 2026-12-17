import { describe, expect, it } from 'vitest'
import * as preChecks from './pre-checks'
import {
  type ProfileForReview,
  checkClaims,
  checkContactDetails,
  checkRate,
  findContactDetails,
  runProfilePreChecks,
} from './pre-checks'

// Made-up numbers: real bands are never written in this repository.
const band = { minCents: 1000, maxCents: 2000 }

describe('checkRate', () => {
  it.each([1000, 1500, 2000])('passes %d, which is inside the band', (rate) => {
    expect(checkRate(rate, band)).toMatchObject({ status: 'ok', title: 'Rate inside band' })
  })

  it.each([
    [999, 'Rate below band'],
    [2001, 'Rate above band'],
  ])('warns about %d', (rate, title) => {
    expect(checkRate(rate, band)).toMatchObject({ status: 'warn', title })
  })

  it('shows the rate and the band, with cents only when needed', () => {
    expect(checkRate(1550, band).detail).toBe('$15.50, band $10 to $20')
  })

  it.each([null, 0, -1500, 1500.5, Number.NaN, Number.POSITIVE_INFINITY, undefined, '1500'])(
    'does not pass the unusable rate %s',
    (rate) => {
      expect(checkRate(rate as number, band)).toMatchObject({ status: 'warn', title: 'Rate not checked' })
    },
  )

  it.each([
    null,
    { minCents: 2000, maxCents: 1000 },
    { minCents: 0, maxCents: 2000 },
    { minCents: 1000, maxCents: Number.POSITIVE_INFINITY },
    { minCents: Number.NaN, maxCents: 2000 },
  ])('does not pass against the unusable band %j', (bad) => {
    expect(checkRate(1500, bad)).toMatchObject({ status: 'warn', title: 'Rate not checked' })
  })
})

describe('checkClaims', () => {
  it('passes when every claim has a source', () => {
    expect(checkClaims([{ label: 'About', sourceIds: ['repo_1'] }])).toMatchObject({
      status: 'ok',
      detail: 'All claims linked.',
    })
  })

  it('passes when claims were looked for and none were found', () => {
    expect(checkClaims([])).toMatchObject({ status: 'ok', detail: 'No claims found.' })
  })

  it('does not pass when nobody has looked for claims', () => {
    expect(checkClaims(null)).toMatchObject({ status: 'warn', title: 'Claims not checked' })
  })

  it.each([[[]], [['']], [['  ', '']]])('treats the sources %j as none', (sourceIds) => {
    expect(checkClaims([{ label: 'About', sourceIds }])).toMatchObject({
      status: 'warn',
      title: '1 claim has no source',
      detail: 'In: About',
    })
  })

  it('counts claims and names each place once', () => {
    const result = checkClaims([
      { label: 'About', sourceIds: [] },
      { label: 'About', sourceIds: [] },
      { label: 'Headline', sourceIds: ['ref_1'] },
      { label: 'Case study 1', sourceIds: [] },
    ])
    expect(result.title).toBe('3 claims have no source')
    expect(result.detail).toBe('In: About, Case study 1')
  })
})

describe('findContactDetails', () => {
  it.each([
    ['Write to jane@example.com', ['email']],
    ['JANE.DOE+work@Example.CO.UK', ['email']],
    ['jane (at) example (dot) com', ['email']],
    ['jane[at]example[dot]io', ['email']],
    ['jane at example dot com', ['email']],
    ['ja​ne@example.com', ['email']],
    ['ｊａｎｅ＠ｅｘａｍｐｌｅ．ｃｏｍ', ['email']],
    ['Call +1 415 555 0100', ['phone']],
    ['Call (415) 555-0100', ['phone']],
    ['415.555.0100', ['phone']],
    ['+91 98765 43210', ['phone']],
    ['9876543210', ['phone']],
    ['+44 20 7946', ['phone']],
    ['See https://example.com/me', ['link']],
    ['http://localhost:3000', ['link']],
    ['www.example.org', ['link']],
    ['My work is on github.com/janedoe.', ['link']],
    ['linkedin.com/in/jane', ['link']],
    ['Ping me at t.me/janedoe', ['link']],
    ['Portfolio: janedoe.dev', ['link']],
    ['Telegram: janedoe', ['handle']],
    ['Telegram - janedoe', ['handle']],
    ['Telegram is @janedoe', ['handle']],
    ['DM me @janedoe on telegram', ['handle']],
    ['my skype is jane.doe', ['handle']],
    ['discord: jane_99 and more', ['handle']],
    ['example.com.au', ['link']],
    ['jane.co.nz', ['link']],
    ['acme.com.br/jane', ['link']],
    ['jane.pk, jane.ca, jane.design and jane.codes', ['link']],
    ['My site is janedoe.com.Thanks', ['link']],
    ['jane.unusualending/portfolio', ['link']],
    ['jane@example dot com', ['email']],
    ['jane@gmail.Com', ['email']],
    ['jane@example.In', ['email']],
    ['jane@example.It', ['email']],
    ['jane@example.At and more', ['email']],
    ['Mail jane@gmail.co.in', ['email']],
    ['Janedoe.In', ['link']],
    ['See janedoe.in for more', ['link']],
    ['Jane.Doe@Gmail.Com', ['email']],
    ['jane@Example.Org', ['email']],
    ['Janedoe.Com', ['link']],
    ['Www.Janedoe.Com', ['link']],
    ['Github.Com/janedoe', ['link']],
    ['LinkedIn.Com/in/jane', ['link']],
    ['Portfolio: Janedoe.Dev', ['link']],
    ['Call +1 415 555 2010. Thanks', ['phone']],
    ['Call 415 555 1999. Thanks', ['phone']],
    ['Phone 98765-42015. ', ['phone']],
    ['Discord: jane#1234', ['handle']],
    ['Skype: live:jane', ['handle']],
    ['Telegram (@janedoe)', ['handle']],
    ['+1 (415) 555 - 0100', ['phone']],
    ['(415) 555 - 0100', ['phone']],
    ['415 / 555 / 0100', ['phone']],
    ['skype @jane.doe', ['handle']],
    ['415-555-1234 / 916-555-9876', ['phone']],
    ['415-555-1234 916-555-9876', ['phone']],
    ['415-555-1234/916-555-9876', ['phone']],
    ['(415) 555-1234 (916) 555-9876', ['phone']],
    ['415 555 1234 916 555 9876', ['phone']],
    ['4155551234 9165559876', ['phone']],
    ['415.555.1234 - 916.555.9876', ['phone']],
    ['415-555-1234\n916-555-9876', ['phone']],
    ['+1 415 555 1234 / 916 555 9876', ['phone']],
    ['+44 20 7946 / 123456789012', ['phone']],
    ['415-555-1234 / 916-555-9876 / 212-555-0100', ['phone']],
    ['Ext 12345 415-555-1234 99', ['phone']],
    ['192.168.100.200 415-555-1234', ['phone']],
    ['06.12.34.56.78 / 06.98.76.54.32', ['phone']],
    ['+33 6.12.34.56.78 06.98.76.54.32', ['phone']],
    ['$50 / 415-555-1234', ['phone']],
    ['Rate $50 415 555 1234', ['phone']],
    ['₹2000 98765 43210', ['phone']],
    ['415–555–1234', ['phone']],
    ['415—555—1234 — 916—555—9876', ['phone']],
    ['(415) 555–0100', ['phone']],
    ['415\u2011555\u20111234', ['phone']],
    ['415 555 2010 - 2015', ['phone']],
    ['03/2019 415-555-1234', ['phone']],
    ['01/2019 - 03/2021 415-555-1234', ['phone']],
    ['+43 1/2012 345', ['phone']],
    ['03/2012 3456', ['phone']],
    ['09/2012 34 56', ['phone']],
    ['Since 2019 — 2025550123', ['phone']],
    ['Since 2019 - 2025550123', ['phone']],
    ['$50 415.555.0100', ['phone']],
    ['$50 415-5550100', ['phone']],
    ['WhatsApp: +1 415 555 0100', ['phone', 'handle']],
    ['jane@example.com or example.com or +1 415 555 0100', ['email', 'phone', 'link']],
  ])('finds contact details in %j', (text, kinds) => {
    expect(findContactDetails(text)).toEqual(kinds)
  })

  it.each([
    '',
    'Senior React Native developer with 9 years of experience.',
    'Node.js, Vue.js, Next.js and D3.js',
    'ASP.NET, ADO.NET and Socket.IO services',
    'I wrote @nxgp/ui style packages and used @Injectable classes.',
    'Worked there 2019 - 2023, then 2023-2024.',
    'Cut build time from 1,200 s to 90 s for 10,000,000 users.',
    'Migrated on 2024-01-15 to TypeScript 6.0.2.',
    'Good at debugging, e.g. memory leaks.',
    'I look at the data and connect the dots.',
    'Built a WhatsApp bot and a Discord integration.',
    'Edited tsconfig.json and vite.config.ts files.',
    'The server ran on 192.168.100.200.',
    'Moved 192.168.100.200 / 192.168.100.201 to the cloud',
    'Order 12345678901234567890',
    'Acme 12/2019 - 06/2023',
    'Acme 03/2019 – 04/2021 / 05/2022',
    'From 15/01/2024 - 20/02/2024',
    '2018 - 2019 - 2020 - 2021',
    '01.2019 – 03.2021',
    '01.2019–03.2021',
    '2019-01 – 2021-03',
    '2019-01 - 2021-03',
    '2019/01 – 2021/03',
    '2019/01 - 2021/03',
    '15.01.2024 – 20.02.2024',
    '15.01.2024 - 20.02.2024',
    '15.01.2024–20.02.2024',
    '24/7 support 100 2019-2021',
    'Raised $5 000 000 - $10 000 000',
    'Budgets of €500 000–1 000 000',
    'Budgets of €500 000-1 000 000',
    'Budget €1.500.000 - 2.500.000',
    'Handled 10000–50000 requests',
    'Scaled 10 000–500 000 users',
    'From 15-01-2024 - 20-02-2024',
    'Served 500 000 (2019-2021)',
    'Grew the team 150–200 (2019–2021)',
    'Discord: built a moderation bot',
    'WhatsApp: built integrations for retail',
    'Integrated Telegram: bots and payments',
    'Skills: React, WhatsApp: Business API',
    'Telegram is great.',
    'Good at solving dot net issues',
    'I was at the dot com bubble',
    'I looked at Django dot io',
    'System.IO, System.Net, java.io, java.net and Draw.io',
    'Calls logger.info(x) and reads user.id',
    'Led work.It shipped in 2020.',
    'From 2024-01-15 10:30 to 2024-02-20',
    'Uptime of 99.999999999%',
    'Shipped in 2020. 1500000 downloads',
    '2021-2022 100+ releases',
    'Saved clients $1 200 000 000 a year, or ₹ 2500000000.',
  ])('leaves ordinary text alone: %j', (text) => {
    expect(findContactDetails(text)).toEqual([])
  })

  it.each([
    'a'.repeat(200_000),
    'a.'.repeat(100_000),
    'a-'.repeat(100_000),
    '1 '.repeat(100_000),
    '1234567890123456 '.repeat(20_000),
    '1.1.1.1 '.repeat(30_000),
    '$1 200 000 '.repeat(20_000),
    '$1' + ' 200'.repeat(50_000),
    'a@'.repeat(100_000),
    'a at '.repeat(40_000),
    ' '.repeat(200_000),
    '('.repeat(100_000) + '1',
    'www.'.repeat(50_000),
    'telegram '.repeat(20_000),
    'telegram: ' + 'a'.repeat(200_000),
    '@a '.repeat(60_000),
    '2020-'.repeat(40_000),
    '01/2019 - '.repeat(20_000),
    '123–'.repeat(50_000),
  ])('stays fast on a very long input (%#)', (text) => {
    const started = performance.now()
    findContactDetails(text)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('gives the same answer when called twice', () => {
    const text = 'jane@example.com, example.com, +1 415 555 0100'
    expect(findContactDetails(text)).toEqual(findContactDetails(text))
  })
})

describe('checkContactDetails', () => {
  it.each([[[]], [[{ label: 'About', text: '  ' }]]])('does not pass when there is no text: %j', (texts) => {
    expect(checkContactDetails(texts)).toMatchObject({ status: 'warn', title: 'Contact details not checked' })
  })

  it('passes text without contact details', () => {
    expect(checkContactDetails([{ label: 'About', text: 'Mobile developer.' }])).toMatchObject({ status: 'ok' })
  })

  it('says where to look without repeating what was found', () => {
    const result = checkContactDetails([
      { label: 'Headline', text: 'Mobile developer' },
      { label: 'About', text: 'Mail jane@example.com or call +1 415 555 0100' },
      { label: 'Case study 1', text: 'Demo at janedoe.dev' },
    ])
    expect(result).toEqual({
      kind: 'contact',
      status: 'warn',
      title: 'Possible contact details',
      detail: 'About: email address, phone number; Case study 1: link',
    })
  })
})

describe('runProfilePreChecks', () => {
  const clean: ProfileForReview = {
    rateCents: 1500,
    rateBand: band,
    texts: [{ label: 'About', text: 'I build offline-first apps.' }],
    claims: [{ label: 'About', sourceIds: ['repo_1'] }],
  }

  it('returns the three checks in a fixed order, all ok for a clean profile', () => {
    expect(runProfilePreChecks(clean).map((c) => [c.kind, c.status])).toEqual([
      ['rate', 'ok'],
      ['claims', 'ok'],
      ['contact', 'ok'],
    ])
  })

  it('warns on everything it cannot check', () => {
    const result = runProfilePreChecks({ rateCents: null, rateBand: null, texts: [], claims: null })
    expect(result.map((c) => c.status)).toEqual(['warn', 'warn', 'warn'])
  })

  it('does not change its input', () => {
    const profile = structuredClone(clean)
    runProfilePreChecks(profile)
    expect(profile).toEqual(clean)
  })

  it('never claims to have matched the photo', () => {
    expect(JSON.stringify(runProfilePreChecks(clean))).not.toMatch(/photo|face/i)
  })
})

describe('people decide', () => {
  it('returns checks to confirm, never an outcome', () => {
    const decisionWords = /reject|deny|denied|block|decline|suspend|disqualif|approve|publish|verdict/i
    for (const name of Object.keys(preChecks)) expect(name).not.toMatch(decisionWords)

    const checks = runProfilePreChecks({
      rateCents: 1,
      rateBand: band,
      texts: [{ label: 'About', text: 'jane@example.com' }],
      claims: [{ label: 'About', sourceIds: [] }],
    })
    for (const check of checks) {
      expect(Object.keys(check).sort()).toEqual(['detail', 'kind', 'status', 'title'])
      expect(['ok', 'warn']).toContain(check.status)
    }
  })
})
