import type { ReactNode } from 'react'
import { OpsShell } from '../../../shells/SidebarShell'

// Temporary preview of the ops shell (NXGP-20). Flag-gated and noindex like every Exchange
// route; remove before launch, once the shell is mounted on its real routes.
export default function Layout({ children }: { children: ReactNode }) {
  return <OpsShell>{children}</OpsShell>
}
