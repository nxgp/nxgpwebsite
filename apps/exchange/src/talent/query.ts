// The list's URL state: reading it, writing it, and turning what is in the form into the next
// URL. Pure and client-safe. Unknown or invalid values are ignored; defaults are left out.
import {
  AVAILABILITY,
  BADGES,
  LISTED_TIERS,
  OVERLAP_HOURS,
  SKILLS,
  TIME_ZONES,
  TRACKS,
  type OverlapHours,
  type TalentQuery,
} from './types'

/** Longer searches are cut: nothing here needs a paragraph. */
export const MAX_SEARCH_LENGTH = 200

export const EMPTY_QUERY: TalentQuery = {
  q: '',
  tracks: [],
  skills: [],
  tiers: [],
  badges: [],
  available: null,
  tz: TIME_ZONES[0].id,
  overlap: null,
  min: null,
  max: null,
  sort: 'best',
}

export type RawParams = Record<string, string | string[] | undefined>

const all = (params: RawParams, key: string): string[] => {
  const value = params[key]
  return value === undefined ? [] : Array.isArray(value) ? value : [value]
}

/** The known values asked for, in the option list's order, so one state has one URL. */
const known = <T extends string>(options: ReadonlyArray<{ id: T }>, asked: string[]): T[] =>
  options.map((o) => o.id).filter((id) => asked.includes(id))

const one = <T extends string>(options: ReadonlyArray<{ id: T }>, value: string | undefined): T | null =>
  options.find((o) => o.id === value)?.id ?? null

/** A typed rate: whole dollars, with an optional "$". `''` is no limit; anything else is invalid. */
export function parseRate(text: string): number | null | 'invalid' {
  const trimmed = text.trim().replace(/^\$\s*/, '')
  if (trimmed === '') return null
  return /^\d{1,5}$/.test(trimmed) ? Number(trimmed) : 'invalid'
}

const rateParam = (value: string | undefined): number | null => {
  const rate = parseRate(value ?? '')
  return rate === 'invalid' ? null : rate
}

const cleanSearch = (text: string) => text.trim().slice(0, MAX_SEARCH_LENGTH).trim()

export function parseQuery(params: RawParams): TalentQuery {
  const first = (key: string) => all(params, key)[0]
  const overlap = Number(first('overlap'))
  return {
    q: cleanSearch(first('q') ?? ''),
    tracks: known(TRACKS, all(params, 'track')),
    skills: known(SKILLS, all(params, 'skill')),
    tiers: known(LISTED_TIERS, all(params, 'tier')),
    badges: known(BADGES, all(params, 'badge')),
    available: one(AVAILABILITY, first('available')),
    tz: one(TIME_ZONES, first('tz')) ?? EMPTY_QUERY.tz,
    overlap: OVERLAP_HOURS.includes(overlap as OverlapHours) ? (overlap as OverlapHours) : null,
    min: rateParam(first('min')),
    max: rateParam(first('max')),
    sort: first('sort') === 'soonest' ? 'soonest' : 'best',
  }
}

export function toSearchParams(query: TalentQuery): URLSearchParams {
  const params = new URLSearchParams()
  if (query.q) params.set('q', query.q)
  for (const id of query.tracks) params.append('track', id)
  for (const id of query.skills) params.append('skill', id)
  for (const id of query.tiers) params.append('tier', id)
  for (const id of query.badges) params.append('badge', id)
  if (query.available) params.set('available', query.available)
  if (query.tz !== EMPTY_QUERY.tz) params.set('tz', query.tz)
  if (query.overlap) params.set('overlap', String(query.overlap))
  if (query.min !== null) params.set('min', String(query.min))
  if (query.max !== null) params.set('max', String(query.max))
  if (query.sort !== 'best') params.set('sort', query.sort)
  return params
}

/** The path as the router wants it (it adds the basePath). Plain links prefix `/exchange`. */
export function talentPath(query: TalentQuery): string {
  const search = toSearchParams(query).toString()
  return search ? `/talent?${search}` : '/talent'
}

/**
 * A profile's URL, with the basePath, for a plain link. It carries the time zone, for the overlap
 * line, and never the search or the filters: a profile link gets passed around, and a search can
 * hold a budget or project details.
 */
export function profilePath(handle: string, tz: TalentQuery['tz']): string {
  const path = `/exchange/talent/${encodeURIComponent(handle)}`
  return tz === EMPTY_QUERY.tz ? path : `${path}?${new URLSearchParams({ tz })}`
}

/** The list's URL in the browser, from its router path. */
export const listUrl = (path: string): string => `/exchange${path}`

/**
 * A stored "Back to talent" value, or `null` unless it is a path to /exchange/talent. The query is
 * read and written again, so only the list's own params get through.
 */
export function backPath(stored: unknown): string | null {
  // Only what URLSearchParams writes: no other path, host, fragment, backslash or control character.
  if (typeof stored !== 'string' || !/^\/exchange\/talent(\?[\w%+&=*.-]*)?$/.test(stored)) return null
  const search = new URLSearchParams(stored.slice('/exchange/talent'.length))
  const params = Object.fromEntries([...search.keys()].map((key) => [key, search.getAll(key)]))
  return listUrl(talentPath(parseQuery(params)))
}

/** Under a rate that can't be read. `applied` is the value still filtering, if any. */
export function rateFormatMessage(applied: number | null): string {
  const message = 'Use whole dollars, such as 80.'
  return applied === null ? message : `${message} Still using ${applied}.`
}

/** True when the minimum is above the maximum: the field says so and neither is applied. */
export function hasRateError({ min, max }: TalentQuery): boolean {
  return min !== null && max !== null && min > max
}

/** How many filters apply. The time zone alone filters nothing, so it is not one. */
export function activeFilterCount(query: TalentQuery): number {
  return (
    query.tracks.length +
    query.skills.length +
    query.tiers.length +
    query.badges.length +
    (query.available ? 1 : 0) +
    (query.overlap ? 1 : 0) +
    ((query.min !== null || query.max !== null) && !hasRateError(query) ? 1 : 0)
  )
}

/** Something to clear: a filter that applies, or rates that need fixing. */
export function canClear(query: TalentQuery): boolean {
  return activeFilterCount(query) > 0 || hasRateError(query)
}

/** Every filter at its default. The search and sort are not filters. */
export const NO_FILTERS = (({ q: _q, sort: _sort, ...filters }) => filters)(EMPTY_QUERY)

export function clearFilters(query: TalentQuery): TalentQuery {
  return { ...query, ...NO_FILTERS }
}

export function toggle<T extends string>(
  options: ReadonlyArray<{ id: T }>,
  chosen: T[],
  id: T,
  on: boolean,
): T[] {
  return known(options, on ? [...chosen, id] : chosen.filter((c) => c !== id))
}

/** Text typed but not yet applied. A field that isn't here follows the URL. */
export type Drafts = { q?: string; min?: string; max?: string }

/** The query with the drafts in it. A rate that doesn't read keeps the applied value. */
export function withDrafts(query: TalentQuery, drafts: Drafts): TalentQuery {
  const rate = (draft: string | undefined, applied: number | null) => {
    if (draft === undefined) return applied
    const parsed = parseRate(draft)
    return parsed === 'invalid' ? applied : parsed
  }
  return {
    ...query,
    q: drafts.q === undefined ? query.q : cleanSearch(drafts.q),
    min: rate(drafts.min, query.min),
    max: rate(drafts.max, query.max),
  }
}

/**
 * The next state after a control changes, with the drafts carried along, or `null` when the
 * URL would not change (so no history entry is made).
 */
export function nextQuery(current: TalentQuery, patch: Partial<TalentQuery>, drafts: Drafts): TalentQuery | null {
  const next = { ...withDrafts(current, drafts), ...patch }
  return talentPath(next) === talentPath(current) ? null : next
}
