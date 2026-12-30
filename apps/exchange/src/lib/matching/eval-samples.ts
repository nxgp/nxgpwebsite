/**
 * Sample briefs for Scout's matching eval (NXGP-43, spec §12: every AI feature has an eval
 * suite in CI). Each sample is a brief, the developers Scout looks at with their pgvector
 * similarity, and what a good answer is: who comes first, who is suggested, and who is left
 * out and why. `eval.test.ts` runs them against the ranking rules. The model eval for Scout's
 * "why they fit" drafts can use the same samples once it runs through the AI layer (NXGP-24).
 *
 * All of it is invented: no real people, clients, rates or scores.
 */
import type { UserId } from '../../server/ids'
import type { CandidateProfile, Evidence, Exclusion, Requirements } from './rules'

export type EvalSample = {
  name: string
  requirements: Requirements
  candidates: { profile: CandidateProfile; similarity: number }[]
  expect: {
    /** The first suggestion, or null when nobody should be suggested. */
    top: string | null
    /** Everyone suggested, in order. */
    order: string[]
    excluded: Record<string, Exclusion>
  }
}

const user = (n: number) => `usr_${String(n).padStart(26, '0')}` as UserId

const evidence = (
  id: string,
  kind: Evidence['kind'],
  skills: string[],
  score: number | null = null,
): Evidence => ({ id, kind, skills, label: `Sample ${kind} ${id}`, score })

const dev = (
  n: number,
  over: Partial<CandidateProfile> & Pick<CandidateProfile, 'evidence'>,
): CandidateProfile => ({
  profileId: `eval_${n}`,
  userId: user(500 + n),
  tier: 'certified',
  published: true,
  inMatching: true,
  rate: { cents: 6000, currency: 'USD' },
  availability: { hoursPerWeek: 40, from: '2027-01-04' },
  workingHours: { start: 14 * 60, end: 22 * 60 },
  ...over,
})

const hours = (start: number, end: number) => ({ start: start * 60, end: end * 60 })

export const EVAL_SAMPLES: EvalSample[] = [
  {
    name: 'mobile app with overlap and a budget',
    requirements: {
      mustHave: ['flutter'],
      niceToHave: ['offline-sync', 'payments'],
      tiers: null,
      hoursPerWeek: 30,
      startBy: '2027-01-11',
      teamHours: hours(16, 0),
      minOverlapHours: 4,
      maxRate: { cents: 7000, currency: 'USD' },
    },
    candidates: [
      {
        profile: dev(1, {
          evidence: [
            evidence('e1', 'credential', ['flutter'], 84),
            evidence('e2', 'work', ['flutter', 'offline-sync', 'payments']),
          ],
        }),
        similarity: 0.71,
      },
      {
        profile: dev(2, {
          evidence: [evidence('e3', 'work', ['flutter'])],
          availability: { hoursPerWeek: 20, from: '2027-02-01' },
        }),
        similarity: 0.83,
      },
      {
        profile: dev(3, { evidence: [evidence('e4', 'work', ['swift'])] }),
        similarity: 0.9,
      },
      {
        profile: dev(4, {
          evidence: [evidence('e5', 'work', ['flutter'])],
          workingHours: hours(4, 12),
        }),
        similarity: 0.8,
      },
      {
        profile: dev(5, {
          evidence: [evidence('e6', 'work', ['flutter', 'payments'])],
          rate: { cents: 9000, currency: 'USD' },
        }),
        similarity: 0.8,
      },
    ],
    expect: {
      top: 'eval_1',
      order: ['eval_1', 'eval_2'],
      excluded: { eval_3: 'must_have', eval_4: 'overlap', eval_5: 'rate' },
    },
  },
  {
    name: 'data engineering, any hours, Nx Core only',
    requirements: {
      mustHave: ['dbt', 'sql'],
      niceToHave: [],
      tiers: ['core'],
      hoursPerWeek: null,
      startBy: null,
      teamHours: null,
      minOverlapHours: null,
      maxRate: null,
    },
    candidates: [
      {
        profile: dev(11, {
          tier: 'core',
          evidence: [evidence('e11', 'credential', ['dbt', 'sql'], 90)],
        }),
        similarity: 0.52,
      },
      {
        profile: dev(12, { evidence: [evidence('e12', 'work', ['dbt', 'sql'])] }),
        similarity: 0.95,
      },
      {
        profile: dev(13, {
          tier: 'core',
          evidence: [evidence('e13', 'work', ['dbt']), evidence('e14', 'review', ['sql'])],
        }),
        similarity: 0.61,
      },
      {
        profile: dev(14, { tier: 'verified', evidence: [evidence('e15', 'work', ['dbt', 'sql'])] }),
        similarity: 0.99,
      },
    ],
    expect: {
      top: 'eval_13',
      order: ['eval_13', 'eval_11'],
      excluded: { eval_12: 'tier', eval_14: 'not_listed' },
    },
  },
  {
    name: 'team hours past midnight UTC',
    requirements: {
      mustHave: ['go'],
      niceToHave: [],
      tiers: null,
      hoursPerWeek: null,
      startBy: null,
      teamHours: hours(23, 7),
      minOverlapHours: 6,
      maxRate: null,
    },
    candidates: [
      {
        profile: dev(21, {
          evidence: [evidence('e21', 'work', ['go'])],
          workingHours: hours(1, 9),
        }),
        similarity: 0.4,
      },
      {
        profile: dev(22, {
          evidence: [evidence('e22', 'work', ['go'])],
          workingHours: hours(22, 6),
        }),
        similarity: 0.4,
      },
      {
        profile: dev(23, {
          evidence: [evidence('e23', 'work', ['go'])],
          workingHours: hours(3, 11),
        }),
        similarity: 0.9,
      },
    ],
    expect: {
      top: 'eval_22',
      order: ['eval_22', 'eval_21'],
      excluded: { eval_23: 'overlap' },
    },
  },
  {
    name: 'nobody fits, so nobody is suggested',
    requirements: {
      mustHave: ['cobol'],
      niceToHave: [],
      tiers: null,
      hoursPerWeek: null,
      startBy: null,
      teamHours: null,
      minOverlapHours: null,
      maxRate: null,
    },
    candidates: [
      { profile: dev(31, { evidence: [evidence('e31', 'work', ['java'])] }), similarity: 0.97 },
      {
        profile: dev(32, { inMatching: false, evidence: [evidence('e32', 'work', ['cobol'])] }),
        similarity: 0.9,
      },
      {
        profile: dev(33, { published: false, evidence: [evidence('e33', 'work', ['cobol'])] }),
        similarity: 0.9,
      },
    ],
    expect: {
      top: null,
      order: [],
      excluded: { eval_31: 'must_have', eval_32: 'not_listed', eval_33: 'not_listed' },
    },
  },
  {
    name: 'a claim without evidence does not count',
    requirements: {
      mustHave: ['rust'],
      niceToHave: ['wasm'],
      tiers: null,
      hoursPerWeek: null,
      startBy: null,
      teamHours: null,
      minOverlapHours: null,
      maxRate: null,
    },
    candidates: [
      {
        // Very similar text, but nothing on the profile shows Rust.
        profile: dev(41, { evidence: [evidence('e41', 'work', ['c'])] }),
        similarity: 0.98,
      },
      {
        profile: dev(42, { evidence: [evidence('e42', 'credential', ['rust', 'wasm'], 77)] }),
        similarity: 0.3,
      },
      {
        profile: dev(43, { evidence: [evidence('e43', 'work', ['rust'])] }),
        similarity: 0.3,
      },
    ],
    expect: {
      top: 'eval_42',
      order: ['eval_42', 'eval_43'],
      excluded: { eval_41: 'must_have' },
    },
  },
]
