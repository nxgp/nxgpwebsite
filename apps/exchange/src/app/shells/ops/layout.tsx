import type { ReactNode } from 'react'
import { OpsStoreProvider } from '../../../ops/OpsStore'
import { OpsShell } from '../../../shells/SidebarShell'

// Temporary preview of the ops shell (NXGP-20) and the review queue (NXGP-22). Flag-gated and
// noindex like every Exchange route; remove before launch, once they are on their real routes.
// The store sits here so changes survive moving between the list and a record.
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <OpsShell>
      <OpsStoreProvider>{children}</OpsStoreProvider>
    </OpsShell>
  )
}
