import type { Metadata } from 'next'
import { Badges } from '../../../vetting/Badges'
import { Intro } from '../../../vetting/Intro'
import { Stages } from '../../../vetting/Stages'
import { WhoDecides } from '../../../vetting/WhoDecides'
import { meta } from '../../../vetting/content'

// robots stays unset here, so the root layout's noindex applies.
export const metadata: Metadata = {
  title: meta.title,
  description: meta.description,
  openGraph: {
    type: 'website',
    siteName: meta.siteName,
    title: meta.title,
    description: meta.description,
    url: meta.url,
    locale: 'en_US',
    images: [meta.image],
  },
  twitter: {
    card: 'summary_large_image',
    title: meta.title,
    description: meta.description,
    images: [meta.image],
  },
}

// How vetting works. The layout around it holds the header, <main> and the footer.
export default function HowVettingWorks() {
  return (
    <>
      <Intro />
      <Stages />
      <WhoDecides />
      <Badges />
    </>
  )
}
