'use client'

// The search, sort and filters, as one GET form. With JavaScript each change becomes a URL
// through the router; the controls show the latest choice while the server catches up.
import { Button } from '@nxgp/ui/basic/Button'
import { Field } from '@nxgp/ui/basic/Field'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useOptimistic, useRef, useState, useTransition } from 'react'
import type { FocusEvent, FormEvent, ReactNode } from 'react'
import {
  activeFilterCount,
  canClear,
  hasRateError,
  nextQuery,
  NO_FILTERS,
  parseRate,
  rateFormatMessage,
  talentPath,
  toggle,
  type Drafts,
} from './query'
import {
  AVAILABILITY,
  BADGES,
  LISTED_TIERS,
  OVERLAP_HOURS,
  SKILLS,
  TIME_ZONES,
  TRACKS,
  type AvailabilityId,
  type OverlapHours,
  type SortId,
  type TalentQuery,
  type TimeZoneId,
} from './types'

const selectClass = 'focus-ring min-h-touch w-full min-w-0 border border-border-input bg-surface px-3 text-app-small text-ink'

export function countText(total: number): string {
  return total === 1 ? '1 developer matches' : `${total} developers match`
}

/** How many options a long group shows before "Show all". */
const COLLAPSED = 6

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="m-0 min-w-0 border-0 border-b border-line p-0 pb-4 lg:pb-3">
      <legend className="label-app mb-1 p-0 text-ink-soft">{legend}</legend>
      {children}
    </fieldset>
  )
}

function Checks<T extends string>({
  legend,
  name,
  options,
  chosen,
  onChange,
  shortens,
}: {
  legend: string
  name: string
  options: ReadonlyArray<{ id: T; label: string }>
  chosen: T[]
  onChange: (chosen: T[]) => void
  /** For a long group: what its options are called, for the "Show all" button. */
  shortens?: string
}) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  // Options ticked since the group was last shortened stay, so unticking one keeps focus.
  const [held, setHeld] = useState<T[]>(chosen)
  if (chosen.some((c) => !held.includes(c))) setHeld([...new Set([...held, ...chosen])])

  const spare = (option: T, i: number) =>
    shortens !== undefined && i >= COLLAPSED && !chosen.includes(option) && !held.includes(option)
  const hasButton = expanded
    ? options.some((o, i) => i >= COLLAPSED && !chosen.includes(o.id))
    : options.some((o, i) => spare(o.id, i))

  return (
    <Group legend={legend}>
      <div id={id}>
        {options.map((option, i) => (
          <label
            key={option.id}
            hidden={!expanded && spare(option.id, i)}
            className="flex min-h-touch cursor-pointer items-center gap-2.5 text-app-small text-ink lg:min-h-8"
          >
            <input
              type="checkbox"
              name={name}
              value={option.id}
              checked={chosen.includes(option.id)}
              onChange={(e) => onChange(toggle(options, chosen, option.id, e.target.checked))}
              className="focus-ring size-4 shrink-0 accent-accent"
            />
            {option.label}
          </label>
        ))}
      </div>
      {hasButton && (
        // Its own button: Button's padding would set it in from the checkboxes.
        <button
          type="button"
          className="focus-ring inline-flex min-h-touch min-w-touch cursor-pointer items-center text-app-small font-medium text-accent hover:text-navy lg:min-h-8"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => {
            if (expanded) setHeld(chosen)
            setExpanded(!expanded)
          }}
        >
          {expanded ? 'Show fewer' : 'Show all'}
          <span className="sr-only"> {shortens}</span>
        </button>
      )}
    </Group>
  )
}

function Select({
  label,
  name,
  value,
  onChange,
  options,
  compact = false,
}: {
  label: string
  name: string
  value: string
  onChange: (value: string) => void
  options: ReadonlyArray<{ value: string; label: string }>
  /** Shorter on desktop, for the filter column. */
  compact?: boolean
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-app-caption text-ink-soft">
      {label}
      <select
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={compact ? `${selectClass} lg:min-h-8` : selectClass}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function TalentControls({
  query,
  total,
  notes,
  children,
}: {
  /** The query the server rendered, from the URL. */
  query: TalentQuery
  total: number
  /** Messages about the search, announced after it like the count. */
  notes: string[]
  /** The results. They stay on screen, marked busy, while the next ones load. */
  children: ReactNode
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [shown, setShown] = useOptimistic(query)
  const [drafts, setDrafts] = useState<Drafts>({})
  const [invalid, setInvalid] = useState<{ min?: boolean; max?: boolean }>({})
  // Open from the start when a field has an error, so it isn't hidden below lg.
  const [open, setOpen] = useState(() => hasRateError(query))
  const status = useRef<HTMLParagraphElement>(null)
  // What was last asked for, so quick changes build on each other rather than on the last render.
  const latest = useRef(query)

  useEffect(() => {
    if (!pending) latest.current = query
  }, [query, pending])

  // After Back or Forward the URL wins over anything typed and not applied.
  useEffect(() => {
    const reset = () => {
      setDrafts({})
      setInvalid({})
    }
    window.addEventListener('popstate', reset)
    return () => window.removeEventListener('popstate', reset)
  }, [])

  function apply(patch: Partial<TalentQuery>, typed: Drafts = drafts) {
    const bad = {
      min: typed.min !== undefined && parseRate(typed.min) === 'invalid',
      max: typed.max !== undefined && parseRate(typed.max) === 'invalid',
    }
    setInvalid(bad)
    // A rate that doesn't read stays in its field, with the error, to be fixed.
    setDrafts({ min: bad.min ? typed.min : undefined, max: bad.max ? typed.max : undefined })
    const next = nextQuery(latest.current, patch, typed)
    if (!next) return
    latest.current = next
    startTransition(() => {
      setShown(next)
      router.push(talentPath(next), { scroll: false })
    })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    apply({})
  }

  function leaveRate(key: 'min' | 'max', event: FocusEvent<HTMLInputElement>) {
    // Switching window also blurs; the field still has focus then.
    if (document.activeElement === event.target) return
    if (drafts[key] !== undefined) apply({})
  }

  const rateField = (key: 'min' | 'max', label: string) => (
    <Field
      label={label}
      className="lg:[&_input]:min-h-8 lg:[&_input]:py-1"
      name={key}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      value={drafts[key] ?? shown[key]?.toString() ?? ''}
      onChange={(e) => {
        const value = e.target.value
        setDrafts((d) => ({ ...d, [key]: value }))
        setInvalid((i) => ({ ...i, [key]: false }))
      }}
      onBlur={(e) => leaveRate(key, e)}
      error={
        invalid[key]
          ? // With the minimum above the maximum, neither is filtering.
            rateFormatMessage(hasRateError(shown) ? null : shown[key])
          : key === 'max' && hasRateError(shown)
            ? 'Set the maximum at or above the minimum. The rate filter is off until then.'
            : undefined
      }
      announceError
    />
  )

  const active = activeFilterCount(shown)

  return (
    <form method="get" action="/exchange/talent" onSubmit={submit} noValidate className="flex flex-col gap-6">
      <div role="search" className="grid grid-cols-2 gap-3 sm:flex sm:items-end">
        <Field
          label="Describe who you need"
          name="q"
          type="search"
          autoComplete="off"
          value={drafts.q ?? shown.q}
          onChange={(e) => {
            const value = e.target.value
            setDrafts((d) => ({ ...d, q: value }))
          }}
          className="col-span-2 min-w-0 sm:flex-1"
        />
        <Button type="submit" variant="secondary">
          Search
        </Button>
        <Button
          variant="secondary"
          className="lg:hidden"
          aria-expanded={open}
          aria-controls="talent-filters"
          onClick={() => setOpen(!open)}
        >
          Filters
          {active > 0 && (
            <span className="whitespace-pre">
              {' '}
              ({active}
              <span className="sr-only"> active</span>)
            </span>
          )}
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start">
        <div id="talent-filters" className={`min-w-0 flex-col gap-4 lg:flex lg:gap-3 ${open ? 'flex' : 'hidden'}`}>
          <Checks legend="Track" name="track" options={TRACKS} chosen={shown.tracks} onChange={(tracks) => apply({ tracks })} />
          <Checks legend="Tier" name="tier" options={LISTED_TIERS} chosen={shown.tiers} onChange={(tiers) => apply({ tiers })} />
          <Checks
            legend="Skills"
            shortens="skills"
            name="skill"
            options={SKILLS}
            chosen={shown.skills}
            onChange={(skills) => apply({ skills })}
          />
          <Checks
            legend="Tool badges"
            shortens="tool badges"
            name="badge"
            options={BADGES}
            chosen={shown.badges}
            onChange={(badges) => apply({ badges })}
          />
          <Group legend="Availability">
            <Select
              compact
              label="Can start"
              name="available"
              value={shown.available ?? ''}
              onChange={(v) => apply({ available: (v || null) as AvailabilityId | null })}
              options={[{ value: '', label: 'Any time' }, ...AVAILABILITY.map((a) => ({ value: a.id, label: a.label }))]}
            />
          </Group>
          <Group legend="Working hours">
            <div className="flex flex-col gap-3">
              <Select
                compact
                label="Your time zone"
                name="tz"
                value={shown.tz}
                onChange={(v) => apply({ tz: v as TimeZoneId })}
                options={TIME_ZONES.map((z) => ({ value: z.id, label: z.label }))}
              />
              <Select
                compact
                label="Overlap with 9 am to 5 pm"
                name="overlap"
                value={shown.overlap?.toString() ?? ''}
                onChange={(v) => apply({ overlap: v ? (Number(v) as OverlapHours) : null })}
                options={[
                  { value: '', label: 'Any' },
                  ...OVERLAP_HOURS.map((h) => ({ value: String(h), label: `At least ${h} hours` })),
                ]}
              />
            </div>
          </Group>
          <Group legend="Hourly rate (US dollars)">
            <div className="grid grid-cols-2 items-start gap-2">
              {rateField('min', 'Minimum')}
              {rateField('max', 'Maximum')}
            </div>
          </Group>
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-4">
              <p ref={status} role="status" tabIndex={-1} className="focus-ring m-0 text-app-body text-navy">
                {countText(total)}
              </p>
              {canClear(shown) && (
                <Button
                  variant="text"
                  onClick={() => {
                    apply(NO_FILTERS, { q: drafts.q })
                    // The button goes away, so focus moves to the count beside it.
                    status.current?.focus()
                  }}
                >
                  Clear filters
                </Button>
              )}
            </div>
            <Select
              label="Sort by"
              name="sort"
              value={shown.sort === 'best' ? '' : shown.sort}
              onChange={(v) => apply({ sort: (v || 'best') as SortId })}
              options={[
                { value: '', label: 'Best match' },
                { value: 'soonest', label: 'Available soonest' },
              ]}
            />
          </div>
          {/* Always there, so a screen reader hears a note that arrives. Empty, it takes no room. */}
          <div role="status" className="flex flex-col gap-3 empty:-mt-3">
            {notes.map((note) => (
              <p key={note} className="m-0 text-app-small text-ink-soft">
                {note}
              </p>
            ))}
          </div>
          <div aria-busy={pending}>{children}</div>
        </div>
      </div>
    </form>
  )
}
