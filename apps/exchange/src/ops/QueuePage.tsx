import { PageHeader } from '@nxgp/ui/layout/PageHeader'
import { ErrorState } from '@nxgp/ui/states/ErrorState'
import { Skeleton } from '@nxgp/ui/states/Skeleton'
import Link from 'next/link'
import { Suspense } from 'react'
import { ShellPage } from '../shells/ShellPage'
import { QueueList } from './QueueList'
import { SampleNotice } from './SampleNotice'
import { secondaryLink, textLink } from './styles'
import type { OpsSource, QueueConfig } from './types'

const PREVIEW_STATES = ['empty', 'loading', 'error'] as const
export type QueuePreviewState = (typeof PREVIEW_STATES)[number]

/** `?state=` from the URL. Anything missing or unknown shows the sample records. */
export function parseQueueState(value: string | string[] | undefined): QueuePreviewState | undefined {
  const first = Array.isArray(value) ? value[0] : value
  return PREVIEW_STATES.find((state) => state === first)
}

const PREVIEWS = [
  { state: undefined, label: 'Sample' },
  { state: 'empty', label: 'Empty' },
  { state: 'loading', label: 'Loading' },
  { state: 'error', label: 'Error' },
] as const

/** Links to each state of the list. next/link, so switching keeps what the person changed. */
function PreviewLinks({ list, current }: { list: string; current: QueuePreviewState | undefined }) {
  return (
    <nav aria-label="Preview states" className="flex flex-wrap gap-1">
      {PREVIEWS.map(({ state, label }) => (
        <Link
          key={label}
          href={state ? `${list}?state=${state}` : list}
          aria-current={state === current ? 'true' : undefined}
          className={state === current ? `${textLink} underline underline-offset-4` : textLink}
        >
          {label}
        </Link>
      ))}
    </nav>
  )
}

async function QueueContent({ queue, source, empty }: { queue: QueueConfig; source: OpsSource; empty: boolean }) {
  const [records, staff] = await Promise.all([empty ? [] : source.records(queue.id), source.staff()])
  return <QueueList queue={queue} records={records} staff={staff} />
}

/** The list page of any queue: its config says what to show, its source where the records come from. */
export function QueuePage({
  queue,
  source,
  state,
}: {
  queue: QueueConfig
  source: OpsSource
  state?: QueuePreviewState
}) {
  const loading = <Skeleton variant="list" label={queue.noun.many} />
  const header = (
    <PageHeader
      size="bar"
      title={queue.label}
      actions={<PreviewLinks list={queue.paths.list} current={state} />}
    />
  )
  return (
    <ShellPage kind="ops" header={header}>
      <SampleNotice />
      {state === 'loading' ? (
        loading
      ) : state === 'error' ? (
        <ErrorState
          title="This page didn't load"
          headingLevel={2}
          primaryAction={
            <Link href={queue.paths.list} className={secondaryLink}>
              Try again
            </Link>
          }
        >
          Something went wrong on our side. Try again, or choose another page.
        </ErrorState>
      ) : (
        <Suspense fallback={loading}>
          <QueueContent queue={queue} source={source} empty={state === 'empty'} />
        </Suspense>
      )}
    </ShellPage>
  )
}
