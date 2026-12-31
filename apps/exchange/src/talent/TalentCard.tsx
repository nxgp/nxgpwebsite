import { Avatar } from '@nxgp/ui/basic/Avatar'
import { Chip } from '@nxgp/ui/basic/Chip'
import { TierBadge } from '@nxgp/ui/basic/TierBadge'
import { profilePath } from './query'
import {
  BADGES,
  SKILLS,
  TIME_ZONES,
  TRACKS,
  type TalentMatch,
  type TalentProfile,
  type TimeZoneId,
} from './types'

const CREDENTIALS_SHOWN = 2

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

/** "Available now · 30 h/week", or the date they are free from. `today` is YYYY-MM-DD. */
export function availabilityText({ from, hoursPerWeek }: TalentProfile['availability'], today: string): string {
  const when = from <= today ? 'Available now' : `From ${day.format(new Date(`${from}T00:00:00Z`))}`
  return `${when} · ${hoursPerWeek} h/week`
}

export function rateText({ cents, currency }: TalentProfile['rate']): string {
  const amount = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: cents % 100 ? 2 : 0,
  }).format(cents / 100)
  return `${amount} an hour`
}

/** Rounded down to the half hour, so it never claims more than there is. */
export function overlapText(minutes: number, zone: TimeZoneId): string {
  const label = TIME_ZONES.find((z) => z.id === zone)!.label
  if (minutes <= 0) return `No overlap with ${label}`
  if (minutes < 60) return `Under 1 h overlap with ${label}`
  return `${Math.floor(minutes / 30) / 2} h overlap with ${label}`
}

/** One developer in the list. The name links to the profile; intros come with later stories. */
export function TalentCard({ match, today, tz }: { match: TalentMatch; today: string; tz: TimeZoneId }) {
  const { profile, matches, overlapMinutes } = match
  return (
    <article className="flex flex-col gap-4 border border-line bg-surface p-4 sm:flex-row sm:p-5">
      <Avatar name={profile.name} size={48} decorative />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="m-0 min-w-0 text-app-h3 break-words text-navy">
              {/* A plain link: a full page load keeps Back right after a same-page jump, which
                  Next's router ignores. */}
              <a
                href={profilePath(profile.handle, tz)}
                className="focus-ring inline-flex min-h-touch min-w-touch items-center text-accent hover:text-navy"
              >
                {profile.name}
              </a>
            </h2>
            <TierBadge tier={profile.tier} />
          </div>
          <p className="m-0 text-app-small text-ink">{profile.headline}</p>
          <p className="m-0 text-app-caption text-ink-soft">
            {profile.location} · {overlapText(overlapMinutes, tz)}
          </p>
          <p className="m-0 text-app-caption text-ink-soft">{TRACKS.find((t) => t.id === profile.track)!.label} track</p>
        </div>
        <ul aria-label="Skills" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
          {profile.skills.map((skill) => (
            <li key={skill.id}>
              <Chip
                variant={skill.evidence === null ? 'default' : 'verified'}
                label={SKILLS.find((s) => s.id === skill.id)!.label}
              />
            </li>
          ))}
        </ul>
        <ul aria-label="Credentials" className="m-0 flex list-none flex-col gap-0.5 p-0 text-app-caption text-ink-soft">
          {profile.credentials.slice(0, CREDENTIALS_SHOWN).map((credential) => (
            <li key={credential}>{credential}</li>
          ))}
        </ul>
        {profile.toolBadges.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-app-caption text-ink-soft">Tool badges:</span>
            {profile.toolBadges.map((id) => (
              <Chip key={id} label={BADGES.find((b) => b.id === id)!.label} />
            ))}
          </div>
        )}
        {matches.length > 0 && <p className="m-0 text-app-small text-ink">Matches: {matches.join(', ')}</p>}
      </div>
      <div className="flex flex-col gap-1 sm:w-48 sm:shrink-0 sm:text-right">
        <p className="m-0 text-app-h3 text-navy">{rateText(profile.rate)}</p>
        <p className="m-0 text-app-caption text-ink-soft">{availabilityText(profile.availability, today)}</p>
      </div>
    </article>
  )
}
