import { Button } from '@nxgp/ui/basic/Button'
import { PageHeader } from '@nxgp/ui/layout/PageHeader'
import type { Metadata } from 'next'
import { ShellPage } from '../../../../shells/ShellPage'

export const metadata: Metadata = { title: 'Profile not available · Nx Exchange' }

// One answer for every missing profile: it never says why.
export default function NotFound() {
  return (
    <div className="mx-auto max-w-340">
      <ShellPage
        kind="client"
        header={<PageHeader title="This profile isn't available" description="It may have moved or been taken down." />}
      >
        <div>
          {/* A plain link, so the basePath is included. */}
          <Button variant="secondary" href="/exchange/talent">
            See all developers
          </Button>
        </div>
      </ShellPage>
    </div>
  )
}
