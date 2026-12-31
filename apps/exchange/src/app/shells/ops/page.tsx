import type { Metadata } from 'next'
import { QueuePage, parseQueueState } from '../../../ops/QueuePage'
import { sampleSource } from '../../../ops/sample/source'
import { vettingQueue } from '../../../ops/sample/vetting'

// No loading.tsx in this folder or in vetting/: it would stream a 200 before a record page
// could call notFound(). The list has its own Suspense boundary instead.

export const metadata: Metadata = { title: 'Vetting · Nx Exchange' }

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

export default async function Page({ searchParams }: Props) {
  const { state } = await searchParams
  return <QueuePage queue={vettingQueue} source={sampleSource} state={parseQueueState(state)} />
}
