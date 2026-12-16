import { describe, expect, it } from 'vitest'
import * as duplicateCheck from './duplicate-check'
import {
  type ApplicantIdentity,
  findDuplicateApplicants,
  normalizeDeviceFingerprint,
  normalizeEmail,
  normalizeGithubUsername,
} from './duplicate-check'

describe('normalizeEmail', () => {
  it.each([
    ['jane@example.com', 'jane@example.com'],
    ['Jane.Doe@Example.COM', 'jane.doe@example.com'],
    ['  jane@example.com  ', 'jane@example.com'],
    ['jane+work@example.com', 'jane@example.com'],
    ['jane+a+b@example.com', 'jane@example.com'],
    ['jane.doe@example.com', 'jane.doe@example.com'],
    ['ｊａｎｅ@example.com', 'jane@example.com'],
  ])('reads %j as %j', (input, expected) => {
    expect(normalizeEmail(input)).toBe(expected)
  })

  it.each([
    ['j.a.n.e@gmail.com', 'jane@gmail.com'],
    ['Jane@GMAIL.com', 'jane@gmail.com'],
    ['jane@googlemail.com', 'jane@gmail.com'],
    ['j.ane+newsletters@googlemail.com', 'jane@gmail.com'],
  ])('treats Gmail %j as %j', (input, expected) => {
    expect(normalizeEmail(input)).toBe(expected)
  })

  it.each([
    'ja\u200Bne@example.com',
    'jane@exam\u00ADple.com',
    '\u200Ejane@example.com\u200F',
  ])('ignores invisible characters in %j', (input) => {
    expect(normalizeEmail(input)).toBe('jane@example.com')
  })

  it('keeps dots for other providers', () => {
    expect(normalizeEmail('j.ane@example.com')).not.toBe(normalizeEmail('jane@example.com'))
  })

  it.each([
    '',
    '   ',
    'plain',
    '@example.com',
    'jane@',
    'jane@@example.com',
    'a@b@example.com',
    'jane doe@example.com',
    'jane@example .com',
    'jane@nodot',
    'jane@.com',
    'jane@example.',
    '+tag@example.com',
    '.@gmail.com',
  ])('returns null for %j', (input) => {
    expect(normalizeEmail(input)).toBeNull()
  })

  it.each([null, undefined, 42, {}, ['a@example.com']])('returns null for non-string %j', (input) => {
    expect(normalizeEmail(input)).toBeNull()
  })
})

describe('normalizeGithubUsername', () => {
  it.each([
    ['octocat', 'octocat'],
    ['Octo-Cat', 'octo-cat'],
    ['  octocat  ', 'octocat'],
    ['@octocat', 'octocat'],
    ['https://github.com/Octocat', 'octocat'],
    ['http://github.com/octocat', 'octocat'],
    ['https://www.github.com/octocat/', 'octocat'],
    ['github.com/octocat', 'octocat'],
    ['https://github.com/octocat?tab=repositories', 'octocat'],
    ['https://github.com/octocat#readme', 'octocat'],
    ['a', 'a'],
    ['a1', 'a1'],
    ['a'.repeat(39), 'a'.repeat(39)],
  ])('reads %j as %j', (input, expected) => {
    expect(normalizeGithubUsername(input)).toBe(expected)
  })

  it.each([
    '',
    '   ',
    '@',
    'octo cat',
    '-octocat',
    'octocat-',
    'octo_cat',
    'octo.cat',
    'a'.repeat(40),
    'https://github.com/octocat/hello-world',
    'https://github.com/',
    'https://gitlab.com/octocat',
    '@@octocat',
  ])('returns null for %j', (input) => {
    expect(normalizeGithubUsername(input)).toBeNull()
  })

  it.each([null, undefined, 7, {}])('returns null for non-string %j', (input) => {
    expect(normalizeGithubUsername(input)).toBeNull()
  })
})

it('ignores invisible characters in a GitHub login', () => {
  expect(normalizeGithubUsername('jane\u200Bdoe')).toBe('janedoe')
  expect(normalizeGithubUsername('\u200Ehttps://github.com/janedoe\u200F')).toBe('janedoe')
})

describe('normalizeDeviceFingerprint', () => {
  it('trims and otherwise compares as given', () => {
    expect(normalizeDeviceFingerprint('  AbC123  ')).toBe('AbC123')
    expect(normalizeDeviceFingerprint('abc123')).not.toBe(normalizeDeviceFingerprint('ABC123'))
  })

  it.each(['', '   ', null, undefined, 0])('returns null for %j', (input) => {
    expect(normalizeDeviceFingerprint(input)).toBeNull()
  })

  it.each(['unknown', 'UNKNOWN', ' null ', 'undefined', 'none', 'N/A', 'na', '0', 'false', 'NaN', '[object Object]', '-', '00000000', '00000000-0000-0000-0000-000000000000'])(
    'treats the placeholder %j as no fingerprint',
    (input) => {
      expect(normalizeDeviceFingerprint(input)).toBeNull()
    },
  )

  it('keeps real fingerprints that merely contain a placeholder word', () => {
    expect(normalizeDeviceFingerprint('unknown-7f3a')).toBe('unknown-7f3a')
    expect(normalizeDeviceFingerprint('0a1b2c')).toBe('0a1b2c')
  })
})

const jane: ApplicantIdentity = {
  id: 'app_new',
  email: 'jane@example.com',
  githubUsername: 'janedoe',
  deviceFingerprint: 'fp-111',
}

describe('findDuplicateApplicants', () => {
  it('is not flagged when there are no earlier applications', () => {
    expect(findDuplicateApplicants(jane, [])).toEqual({ flagged: false, matches: [] })
  })

  it('is not flagged when nothing matches', () => {
    const result = findDuplicateApplicants(jane, [
      { id: 'app_1', email: 'sam@example.com', githubUsername: 'samsmith', deviceFingerprint: 'fp-222' },
    ])
    expect(result).toEqual({ flagged: false, matches: [] })
  })

  it('flags the same email', () => {
    const result = findDuplicateApplicants(jane, [{ id: 'app_1', email: 'jane@example.com' }])
    expect(result.flagged).toBe(true)
    expect(result.matches).toHaveLength(1)
    expect(result.matches[0]?.existingId).toBe('app_1')
    expect(result.matches[0]?.signals.map((s) => s.kind)).toEqual(['email'])
  })

  it.each([
    'JANE@EXAMPLE.COM',
    ' jane@example.com ',
    'jane+second@example.com',
  ])('flags the email spelled as %j', (email) => {
    const result = findDuplicateApplicants(jane, [{ id: 'app_1', email }])
    expect(result.matches.map((m) => m.existingId)).toEqual(['app_1'])
  })

  it('flags Gmail spellings of the same mailbox', () => {
    const gmailUser: ApplicantIdentity = { id: 'app_new', email: 'jane.doe@gmail.com' }
    const result = findDuplicateApplicants(gmailUser, [
      { id: 'app_1', email: 'janedoe+jobs@googlemail.com' },
    ])
    expect(result.flagged).toBe(true)
  })

  it('does not treat other providers dotted names as the same mailbox', () => {
    const result = findDuplicateApplicants(
      { id: 'app_new', email: 'j.doe@example.com' },
      [{ id: 'app_1', email: 'jdoe@example.com' }],
    )
    expect(result.flagged).toBe(false)
  })

  it('flags the same GitHub profile however it was written', () => {
    for (const githubUsername of ['JaneDoe', '@janedoe', 'https://github.com/janedoe']) {
      const result = findDuplicateApplicants(jane, [{ id: 'app_1', githubUsername }])
      expect(result.matches[0]?.signals.map((s) => s.kind)).toEqual(['github'])
    }
  })

  it('flags the same device', () => {
    const result = findDuplicateApplicants(jane, [{ id: 'app_1', deviceFingerprint: ' fp-111 ' }])
    expect(result.matches[0]?.signals.map((s) => s.kind)).toEqual(['device'])
  })

  it('does not flag two applicants who both have a placeholder fingerprint', () => {
    const result = findDuplicateApplicants(
      { id: 'app_new', deviceFingerprint: 'unknown' },
      [{ id: 'app_1', deviceFingerprint: 'unknown' }, { id: 'app_2', deviceFingerprint: 'null' }],
    )
    expect(result.flagged).toBe(false)
  })

  it('does not match device fingerprints that differ only by case', () => {
    const result = findDuplicateApplicants(
      { id: 'app_new', deviceFingerprint: 'AbC' },
      [{ id: 'app_1', deviceFingerprint: 'abc' }],
    )
    expect(result.flagged).toBe(false)
  })

  it('reports every signal that matches an earlier application, in a fixed order', () => {
    const result = findDuplicateApplicants(jane, [
      {
        id: 'app_1',
        deviceFingerprint: 'fp-111',
        githubUsername: 'janedoe',
        email: 'Jane@Example.com',
      },
    ])
    expect(result.matches).toHaveLength(1)
    expect(result.matches[0]?.signals.map((s) => s.kind)).toEqual(['email', 'github', 'device'])
  })

  it('lists matches in the order the earlier applications were given', () => {
    const result = findDuplicateApplicants(jane, [
      { id: 'app_3', githubUsername: 'janedoe' },
      { id: 'app_1', email: 'jane@example.com' },
      { id: 'app_2', email: 'other@example.com' },
      { id: 'app_4', deviceFingerprint: 'fp-111' },
    ])
    expect(result.matches.map((m) => m.existingId)).toEqual(['app_3', 'app_1', 'app_4'])
  })

  it('never lets a missing field match another missing field', () => {
    const bare: ApplicantIdentity = { id: 'app_new' }
    const result = findDuplicateApplicants(bare, [
      { id: 'app_1' },
      { id: 'app_2', email: null, githubUsername: null, deviceFingerprint: null },
      { id: 'app_3', email: '', githubUsername: '', deviceFingerprint: '' },
    ])
    expect(result.flagged).toBe(false)
  })

  it('never lets two unusable values match each other', () => {
    const result = findDuplicateApplicants(
      { id: 'app_new', email: 'not-an-email', githubUsername: 'not a login' },
      [{ id: 'app_1', email: 'not-an-email', githubUsername: 'not a login' }],
    )
    expect(result.flagged).toBe(false)
  })

  it('skips the applicants own earlier record', () => {
    const result = findDuplicateApplicants(jane, [{ ...jane }])
    expect(result.flagged).toBe(false)
  })

  it('still flags other records when the applicants own record is in the list', () => {
    const result = findDuplicateApplicants(jane, [{ ...jane }, { id: 'app_1', email: 'jane@example.com' }])
    expect(result.matches.map((m) => m.existingId)).toEqual(['app_1'])
  })

  it('merges repeats of the same earlier id into one match', () => {
    const result = findDuplicateApplicants(jane, [
      { id: 'app_1', email: 'jane@example.com' },
      { id: 'app_1', email: 'jane+x@example.com', githubUsername: 'janedoe' },
    ])
    expect(result.matches).toHaveLength(1)
    expect(result.matches[0]?.signals.map((s) => s.kind)).toEqual(['email', 'github'])
  })

  it('keeps the signal order when repeats of an id are merged', () => {
    const result = findDuplicateApplicants(jane, [
      { id: 'app_1', deviceFingerprint: 'fp-111' },
      { id: 'app_1', githubUsername: 'janedoe' },
      { id: 'app_1', email: 'jane@example.com' },
    ])
    expect(result.matches[0]?.signals.map((s) => s.kind)).toEqual(['email', 'github', 'device'])
  })

  it('does not change its inputs', () => {
    const applicant = Object.freeze({ ...jane })
    const earlier = Object.freeze([
      Object.freeze({ id: 'app_1', email: 'JANE@example.com', githubUsername: '@JaneDoe' }),
    ])
    const before = JSON.stringify([applicant, earlier])
    findDuplicateApplicants(applicant, earlier)
    expect(JSON.stringify([applicant, earlier])).toBe(before)
  })

  it('gives the same answer when called twice', () => {
    const earlier = [{ id: 'app_1', email: 'jane@example.com' }]
    expect(findDuplicateApplicants(jane, earlier)).toEqual(findDuplicateApplicants(jane, earlier))
  })

  it('finds a match among many earlier applications', () => {
    const earlier: ApplicantIdentity[] = Array.from({ length: 20_000 }, (_, i) => ({
      id: `app_${i}`,
      email: `person${i}@example.com`,
      githubUsername: `user${i}`,
      deviceFingerprint: `crowd-device-${i}`,
    }))
    earlier[12_345] = { id: 'app_target', email: 'JANE@example.com' }
    const result = findDuplicateApplicants(jane, earlier)
    expect(result.matches.map((m) => m.existingId)).toEqual(['app_target'])
  })
})

describe('what the result tells Ops', () => {
  it('gives a plain-language reason that does not repeat the matched value', () => {
    const secrets = ['jane@example.com', 'janedoe', 'fp-111']
    const result = findDuplicateApplicants(jane, [
      { id: 'app_1', email: 'jane@example.com', githubUsername: 'janedoe', deviceFingerprint: 'fp-111' },
    ])
    const reasons = result.matches.flatMap((m) => m.signals.map((s) => s.reason))
    expect(reasons).toHaveLength(3)
    for (const reason of reasons) {
      expect(reason.length).toBeGreaterThan(10)
      for (const secret of secrets) expect(reason).not.toContain(secret)
    }
  })

  it('warns that a shared device is not proof', () => {
    const result = findDuplicateApplicants(jane, [{ id: 'app_1', deviceFingerprint: 'fp-111' }])
    expect(result.matches[0]?.signals[0]?.reason).toMatch(/shared/i)
  })
})

describe('people decide', () => {
  const decisionWords = /reject|deny|denied|block|decline|ban|suspend|disqualif|approve|fail|score|verdict/i

  it('exports nothing that sounds like a decision', () => {
    for (const name of Object.keys(duplicateCheck)) expect(name).not.toMatch(decisionWords)
  })

  it('returns only a flag and the evidence, never an outcome', () => {
    const result = findDuplicateApplicants(jane, [{ id: 'app_1', email: 'jane@example.com' }])
    expect(Object.keys(result).sort()).toEqual(['flagged', 'matches'])
    expect(Object.keys(result.matches[0] ?? {}).sort()).toEqual(['existingId', 'signals'])
    expect(Object.keys(result.matches[0]?.signals[0] ?? {}).sort()).toEqual(['kind', 'reason'])
  })
})
