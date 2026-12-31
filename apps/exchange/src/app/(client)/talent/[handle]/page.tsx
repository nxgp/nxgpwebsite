import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { sharedMinutes } from '../../../../talent/hours'
import { parseQuery, type RawParams } from '../../../../talent/query'
import { dayFrom } from '../../../../talent/search'
import { getTalentSource } from '../../../../talent/source'
import { TalentProfileView } from '../../../../talent/TalentProfileView'

// The read-only profile (NXGP-36), on sample data. No loading.tsx here on purpose: its Suspense
// boundary would send a 200 before notFound() could set the 404.

type Props = { params: Promise<{ handle: string }>; searchParams: Promise<RawParams> }

const lookup = cache((handle: string) => getTalentSource().profile(handle, new Date()))

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const detail = await lookup((await params).handle)
  // The missing title never names the handle, or a person who is hidden.
  return { title: `${detail ? detail.profile.name : 'Profile not available'} · Nx Exchange` }
}

export default async function Page({ params, searchParams }: Props) {
  const detail = await lookup((await params).handle)
  if (!detail) notFound()
  // Only the time zone is read from the URL.
  const { tz } = parseQuery(await searchParams)
  const now = new Date()

  return (
    <TalentProfileView detail={detail} today={dayFrom(now)} tz={tz} overlapMinutes={sharedMinutes(detail.profile, tz, now)} />
  )
}
