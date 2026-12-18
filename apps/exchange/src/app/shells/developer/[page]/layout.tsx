import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { findPage } from '../../../../shells/nav'

// Rejects a page the developer shell doesn't have before anything streams, so the answer is a real
// 404. A notFound() from the page itself comes too late: loading.tsx below starts streaming
// the response, and a streamed response keeps its 200.
export default async function PageLayout({
  children,
  params,
}: {
  children: ReactNode
  params: Promise<{ page: string }>
}) {
  const { page } = await params
  if (!findPage('developer', page)) notFound()
  return children
}
