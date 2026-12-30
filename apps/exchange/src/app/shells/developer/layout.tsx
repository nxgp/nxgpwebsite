import type { ReactNode } from 'react'
import { DeveloperShell } from '../../../shells/SidebarShell'

// Temporary preview of the developer shell (NXGP-20). Flag-gated and noindex like every Exchange
// route; remove before launch, once the shell is mounted on its real routes.
export default function Layout({ children }: { children: ReactNode }) {
  return <DeveloperShell>{children}</DeveloperShell>
}
