import type { ReactNode } from 'react'
import { ClientShell } from '../../../shells/ClientShell'

// Temporary preview of the client shell (NXGP-20). Flag-gated and noindex like every Exchange
// route; remove before launch, once the shell is mounted on its real routes.
export default function Layout({ children }: { children: ReactNode }) {
  return <ClientShell>{children}</ClientShell>
}
