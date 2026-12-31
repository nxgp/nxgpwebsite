import type { ReactNode } from 'react'
import { ClientShell } from '../../shells/ClientShell'

// Client pages: the top header from NXGP-20. Flag-gated and noindex like every Exchange route.
export default function Layout({ children }: { children: ReactNode }) {
  return <ClientShell>{children}</ClientShell>
}
