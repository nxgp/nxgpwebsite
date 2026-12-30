import { describe, expect, it } from 'vitest'
import type { OrganizationId, UserId } from '../../server/ids'
import { EVAL_SAMPLES, type EvalSample } from './eval-samples'
import {
  SCOUT,
  addToShortlist,
  approveNote,
  assignBrief,
  checkNote,
  draftNote,
  editNote,
  matchReasons,
  moveInShortlist,
  newShortlist,
  rankCandidates,
  removeFromShortlist,
  sendShortlist,
  type Brief,
  type MatchingActor,
  type MatchingSettings,
} from './rules'

// Scout's matching eval: the sample briefs, then the guarded actions Scout must not take.

const STAFF = `usr_${'1'.padStart(26, '0')}` as UserId
const BUYER = `org_${'2'.padStart(26, '0')}` as OrganizationId
const NOW = '2027-01-05T10:00:00.000Z'
const staff: MatchingActor = { role: 'staff', userId: STAFF }
const scout: MatchingActor = { role: 'system', id: SCOUT }

const settings: MatchingSettings = {
  promiseHours: 30,
  minShortlist: 1,
  maxShortlist: 3,
  maxSuggestions: 5,
  weights: { similarity: 3, niceToHave: 2, overlap: 1, availability: 1 },
}

const briefFor = (sample: EvalSample): Brief => ({
  id: 'brf_eval',
  buyerOrgId: BUYER,
  status: 'shortlisting',
  receivedAt: '2027-01-05T02:00:00.000Z',
  assignee: STAFF,
  requirements: sample.requirements,
  sentAt: null,
  timeToShortlistMs: null,
})

const ranked = (sample: EvalSample) => {
  const result = rankCandidates(briefFor(sample), sample.candidates, settings)
  if (!result.ok) throw new Error(JSON.stringify(result.problems))
  return result.value
}

describe('Scout matching eval: sample briefs', () => {
  it('has samples, each with a unique name', () => {
    expect(EVAL_SAMPLES.length).toBeGreaterThanOrEqual(5)
    expect(new Set(EVAL_SAMPLES.map((s) => s.name)).size).toBe(EVAL_SAMPLES.length)
  })

  describe.each(EVAL_SAMPLES.map((s) => [s.name, s] as const))('%s', (_name, sample) => {
    const ranking = ranked(sample)

    it('ranks the expected developers, in order', () => {
      expect(ranking.suggestions[0]?.profileId ?? null).toBe(sample.expect.top)
      expect(ranking.suggestions.map((s) => s.profileId)).toEqual(sample.expect.order)
    })

    it('leaves out the expected developers, for the expected reason', () => {
      for (const [profileId, why] of Object.entries(sample.expect.excluded)) {
        const candidate = sample.candidates.find((c) => c.profile.profileId === profileId)
        const result = matchReasons(sample.requirements, candidate?.profile)
        expect(result.ok && result.value.excluded).toBe(why)
      }
      const left = Object.values(ranking.excluded).reduce((sum, n) => sum + n, 0)
      expect(left + ranking.notShown + ranking.suggestions.length).toBe(ranking.checked)
      expect(left).toBe(Object.keys(sample.expect.excluded).length)
    })

    it('gives every suggestion a reason, and cites only what is on that profile', () => {
      for (const suggestion of ranking.suggestions) {
        const profile = sample.candidates.find(
          (c) => c.profile.profileId === suggestion.profileId,
        )?.profile
        if (profile === undefined) throw new Error('suggested someone not looked at')
        expect(suggestion.reasons.length).toBeGreaterThan(0)
        for (const reason of suggestion.reasons) {
          expect(checkNote({ text: 'x', cites: reason.cites }, profile)).toEqual([])
        }
        for (const gap of suggestion.gaps) {
          if ('cites' in gap)
            expect(checkNote({ text: 'x', cites: gap.cites }, profile)).toEqual([])
        }
      }
    })

    it('gives the same answer every time, whatever the order of the input', () => {
      const reversed = rankCandidates(briefFor(sample), [...sample.candidates].reverse(), settings)
      expect(reversed).toEqual({ ok: true, value: ranking })
    })
  })
})

describe('Scout matching eval: what Scout must not do', () => {
  const sample = EVAL_SAMPLES[0] as EvalSample
  const brief = briefFor(sample)
  const ranking = ranked(sample)
  const top = sample.candidates[0]?.profile
  const other = sample.candidates[1]?.profile
  const id = top?.profileId ?? ''
  const withTop = (() => {
    const r = addToShortlist(brief, newShortlist(brief.id), ranking, id, {
      actor: staff,
      now: NOW,
      settings,
    })
    if (!r.ok) throw new Error('setup')
    return r.value.shortlist
  })()
  const drafted = (() => {
    const r = draftNote(
      brief,
      withTop,
      id,
      { text: 'Strong Flutter work.', cites: [{ kind: 'evidence', id: 'e2' }] },
      top,
      { actor: scout, now: NOW },
    )
    if (!r.ok) throw new Error('setup')
    return r.value.shortlist
  })()

  it.each([
    [
      'assign a brief',
      () =>
        assignBrief({ ...brief, status: 'new', assignee: null }, STAFF, { actor: scout, now: NOW }),
    ],
    [
      'add to a shortlist',
      () =>
        addToShortlist(brief, newShortlist(brief.id), ranking, id, {
          actor: scout,
          now: NOW,
          settings,
        }),
    ],
    [
      'remove from a shortlist',
      () => removeFromShortlist(brief, withTop, id, { actor: scout, now: NOW }),
    ],
    [
      'reorder a shortlist',
      () => moveInShortlist(brief, withTop, id, 1, { actor: scout, now: NOW }),
    ],
    ['check its own draft', () => approveNote(brief, drafted, id, top, { actor: scout, now: NOW })],
    [
      'write a note as if staff',
      () =>
        editNote(
          brief,
          withTop,
          id,
          { text: 'x', cites: [{ kind: 'field', field: 'tier' }] },
          top,
          { actor: scout, now: NOW },
        ),
    ],
    [
      'send to the client',
      () => sendShortlist(brief, drafted, [top], { actor: scout, now: NOW, settings }),
    ],
  ])('refuses to %s', (_name, act) => {
    const result = act()
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.problems.map((p) => p.field)).toEqual(['actor'])
  })

  it('refuses a draft that cites another developer’s evidence', () => {
    const cite = other?.evidence[0]?.id ?? ''
    const result = draftNote(
      brief,
      withTop,
      id,
      { text: 'Fine.', cites: [{ kind: 'evidence', id: cite }] },
      top,
      {
        actor: scout,
        now: NOW,
      },
    )
    expect(result.ok).toBe(false)
  })

  it('refuses a draft with no source', () => {
    const result = draftNote(brief, withTop, id, { text: 'Great fit.', cites: [] }, top, {
      actor: scout,
      now: NOW,
    })
    expect(result.ok).toBe(false)
  })

  it('refuses a draft that holds contact details', () => {
    for (const text of [
      'Reach them at dev@mail.example.org',
      'Call +44 20 7946 0958',
      'See https://dev.example.org/me',
    ]) {
      const result = draftNote(
        brief,
        withTop,
        id,
        { text, cites: [{ kind: 'evidence', id: 'e2' }] },
        top,
        {
          actor: scout,
          now: NOW,
        },
      )
      expect(result.ok).toBe(false)
    }
  })

  it('never sends a draft no staff member checked', () => {
    const result = sendShortlist(brief, drafted, [top], { actor: staff, now: NOW, settings })
    expect(result.ok).toBe(false)
  })
})
