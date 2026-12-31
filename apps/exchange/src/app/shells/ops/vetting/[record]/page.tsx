import type { Metadata } from 'next'
import { RecordPage } from '../../../../../ops/RecordPage'
import { sampleSource } from '../../../../../ops/sample/source'
import { vettingQueue } from '../../../../../ops/sample/vetting'

type Props = { params: Promise<{ record: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { record } = await params
  const found = await sampleSource.record(vettingQueue.id, record)
  return { title: found ? `${found.title} · Vetting · Nx Exchange` : 'Record not available · Nx Exchange' }
}

export default async function Page({ params }: Props) {
  const { record } = await params
  return <RecordPage queue={vettingQueue} source={sampleSource} recordId={record} />
}
