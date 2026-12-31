import { Button } from '@nxgp/ui/basic/Button'
import { EmptyState } from '@nxgp/ui/states/EmptyState'
import { talentPath } from './query'
import type { NextStep } from './source'
import { TalentCard } from './TalentCard'
import type { TalentMatch, TimeZoneId } from './types'

export function TalentResults({
  matches,
  today,
  next,
  tz,
}: {
  matches: TalentMatch[]
  today: string
  tz: TimeZoneId
  /** Shown when the list is empty. */
  next: NextStep | null
}) {
  return (
    <div className="flex flex-col gap-3">
      {next ? (
        <EmptyState
          title="No one matches all of that"
          headingLevel={2}
          primaryAction={
            // A plain link, so the basePath is included.
            <Button variant="secondary" href={`/exchange${talentPath(next.query)}`}>
              {next.label}
            </Button>
          }
        >
          {next.notFound
            ? `Nothing in these profiles mentions ${next.notFound.map((word) => `“${word}”`).join(' or ')}.`
            : 'Loosen the search or filters to see more developers.'}
        </EmptyState>
      ) : (
        <>
          <p className="m-0 text-app-caption text-ink-soft">
            A ✓ marks a skill with evidence behind it. Other skills are only mentioned.
          </p>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {matches.map((match) => (
              <li key={match.profile.id}>
                <TalentCard match={match} today={today} tz={tz} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
