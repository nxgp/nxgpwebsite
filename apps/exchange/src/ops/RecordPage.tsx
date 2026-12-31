import { PageHeader } from '@nxgp/ui/layout/PageHeader'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ShellPage } from '../shells/ShellPage'
import { ArrivalFocus } from './ArrivalFocus'
import { RecordView } from './RecordView'
import { SampleNotice } from './SampleNotice'
import { textLink } from './styles'
import type { OpsSource, QueueConfig } from './types'

/**
 * One record of any queue. The record is read before anything renders, so an unknown id answers
 * with a real 404: don't put a loading.tsx or a Suspense boundary above this.
 */
export async function RecordPage({
  queue,
  source,
  recordId,
}: {
  queue: QueueConfig
  source: OpsSource
  recordId: string
}) {
  const record = await source.record(queue.id, recordId)
  if (!record) notFound()
  const [me, staff] = await Promise.all([source.me(), source.staff()])

  const header = (
    <ArrivalFocus queueId={queue.id} recordId={record.id}>
      <PageHeader size="bar" title={record.title} description={record.subtitle} />
    </ArrivalFocus>
  )
  return (
    <ShellPage kind="ops" header={header}>
      <Link href={queue.paths.list} className={`${textLink} -ml-2 self-start`}>
        Back to {queue.label}
      </Link>
      <SampleNotice />
      <RecordView queue={queue} record={record} me={me} staff={staff} />
    </ShellPage>
  )
}
