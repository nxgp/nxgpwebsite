import { Avatar } from '@nxgp/ui/basic/Avatar'
import { Chip } from '@nxgp/ui/basic/Chip'
import { TierBadge } from '@nxgp/ui/basic/TierBadge'
import { Notice } from '@nxgp/ui/states/Notice'
import { ShellPage } from '../shells/ShellPage'
import { BackToTalent } from './BackToTalent'
import { monthDate, workingHoursText } from './dates'
import { SkillPassport } from './SkillPassport'
import { availabilityText, overlapText, rateText } from './TalentCard'
import { BADGES, SKILLS, TRACKS, type ProfileWork, type TalentProfileDetail, type TimeZoneId } from './types'

/** One developer's profile (NXGP-36), read-only. No actions: intros come with later stories. */
export function TalentProfileView({
  detail: { profile, credentials, work, otherCredentials },
  today,
  tz,
  overlapMinutes,
}: {
  detail: TalentProfileDetail
  /** YYYY-MM-DD. */
  today: string
  tz: TimeZoneId
  /** Shared with the client's day in `tz`. */
  overlapMinutes: number
}) {
  return (
    <div className="mx-auto max-w-340">
      <ShellPage kind="client">
        <BackToTalent />
        <Notice tone="info">Sample data. This person, their scores and their rate are invented.</Notice>
        <div className="grid gap-6 break-words lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
          <div className="flex min-w-0 gap-4 lg:col-start-1 lg:row-start-1">
            <Avatar name={profile.name} size={48} decorative />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h1 className="m-0 min-w-0 text-app-h1 text-navy">{profile.name}</h1>
                <TierBadge tier={profile.tier} />
              </div>
              <p className="m-0 text-app-caption text-ink-soft">{TRACKS.find((t) => t.id === profile.track)!.label} track</p>
              <p className="m-0 text-app-body text-ink">{profile.headline}</p>
              <p className="m-0 text-app-small text-ink-soft">{profile.location}</p>
            </div>
          </div>

          <section className="flex min-w-0 flex-col gap-2 border border-line bg-surface p-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            <h2 className="m-0 text-app-h3 text-navy">Rate and availability</h2>
            <p className="m-0 text-app-h2 text-navy">{rateText(profile.rate)}</p>
            <p className="m-0 text-app-small text-ink">{availabilityText(profile.availability, today)}</p>
            <p className="m-0 text-app-small text-ink-soft">{workingHoursText(profile.localHours, profile.location)}</p>
            <p className="m-0 text-app-small text-ink-soft">{overlapText(overlapMinutes, tz)}</p>
          </section>

          <div className="flex min-w-0 flex-col gap-8 lg:col-start-1 lg:row-start-2">
            <section className="flex flex-col gap-3">
              <h2 className="m-0 text-app-h2 text-navy">Skills</h2>
              <p className="m-0 text-app-caption text-ink-soft">
                A ✓ marks a skill with evidence behind it. Other skills are only mentioned.
              </p>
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
              {profile.toolBadges.length > 0 && (
                <>
                  <h3 id="tool-badges" className="m-0 text-app-h3 text-navy">
                    Tool badges
                  </h3>
                  <ul aria-labelledby="tool-badges" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                    {profile.toolBadges.map((id) => {
                      // A listed badge always has its live credential.
                      const { expiresAt } = credentials.find((c) => c.badge === id)!
                      return (
                        <li key={id}>
                          <Chip label={`${BADGES.find((b) => b.id === id)!.label} · expires ${monthDate(expiresAt)}`} />
                        </li>
                      )
                    })}
                  </ul>
                </>
              )}
            </section>

            <SkillPassport credentials={credentials} skills={profile.skills} />

            <Work work={work} otherCredentials={otherCredentials} />
          </div>
        </div>
      </ShellPage>
    </div>
  )
}

function Work({ work, otherCredentials }: { work: ProfileWork[]; otherCredentials: string[] }) {
  if (!work.length && !otherCredentials.length) return null
  return (
    <section className="flex flex-col gap-3">
      <h2 className="m-0 text-app-h2 text-navy">Work</h2>
      {work.length > 0 && (
        <>
          <p className="m-0 text-app-caption text-ink-soft">Past work, as the developer describes it.</p>
          {work.map((item) => (
            <article key={item.title} className="flex flex-col gap-2 border border-line bg-surface p-4">
              <p className="label-app m-0 text-ink-soft">{item.client}</p>
              <h3 className="m-0 text-app-h3 text-navy">{item.title}</h3>
              <p className="m-0 text-app-small text-ink">{item.result}</p>
              <ul aria-label="Skills used" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                {item.skills.map((skill) => (
                  <li key={skill}>
                    <Chip label={skill} />
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </>
      )}
      {otherCredentials.length > 0 && (
        <>
          <h3 className="m-0 text-app-h3 text-navy">Listed by the developer, not checked by NXGP</h3>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-app-small text-ink">
            {otherCredentials.map((credential) => (
              <li key={credential}>{credential}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
