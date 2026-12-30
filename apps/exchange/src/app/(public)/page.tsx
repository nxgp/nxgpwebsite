import type { Metadata } from 'next'
import { Hero } from '../../home/Hero'
import { Trust } from '../../home/Trust'
import { VettingSteps } from '../../home/VettingSteps'
import { WaysToBuy } from '../../home/WaysToBuy'
import { meta } from '../../home/content'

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

// The public home page. The layout around it holds the header, <main> and the footer.
export default function Home() {
  return (
    <>
      <Hero />
      <WaysToBuy />
      <VettingSteps />
      <Trust />
    </>
  )
}
