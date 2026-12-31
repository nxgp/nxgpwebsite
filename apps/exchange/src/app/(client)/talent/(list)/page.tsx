import { PageHeader } from '@nxgp/ui/layout/PageHeader'
import { Notice } from '@nxgp/ui/states/Notice'
import type { Metadata } from 'next'
import { ShellPage } from '../../../../shells/ShellPage'
import { dayFrom, searchNotes } from '../../../../talent/search'
import { parseQuery, talentPath, type RawParams } from '../../../../talent/query'
import { getTalentSource, nextStep } from '../../../../talent/source'
import { RememberList } from '../../../../talent/BackToTalent'
import { TalentControls } from '../../../../talent/TalentControls'
import { TalentResults } from '../../../../talent/TalentResults'

export const metadata: Metadata = { title: 'Talent · Nx Exchange' }

// The read-only talent list (NXGP-40), on sample data. Its state is all in the URL.
export default async function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  const query = parseQuery(await searchParams)
  const now = new Date()
  const source = getTalentSource()
  const { total, matches } = await source.search(query, now)

  return (
    <div className="mx-auto max-w-340">
      <ShellPage kind="client" header={<PageHeader title="Vetted contract developers" />}>
        <RememberList path={talentPath(query)} />
        <Notice tone="info">Sample data. These people and their rates are invented to show how the list works.</Notice>
        <TalentControls query={query} total={total} notes={searchNotes(query.q)}>
          <TalentResults
            matches={matches}
            today={dayFrom(now)}
            tz={query.tz}
            next={total === 0 ? await nextStep(source, query, now) : null}
          />
        </TalentControls>
      </ShellPage>
    </div>
  )
}
