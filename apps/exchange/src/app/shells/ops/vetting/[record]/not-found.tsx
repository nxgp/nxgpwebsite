import { PageHeader } from '@nxgp/ui/layout/PageHeader'
import { EmptyState } from '@nxgp/ui/states/EmptyState'
import Link from 'next/link'
import { secondaryLink } from '../../../../../ops/styles'
import { vettingQueue } from '../../../../../ops/sample/vetting'
import { ShellPage } from '../../../../../shells/ShellPage'

export default function NotFound() {
  return (
    <ShellPage kind="ops" header={<PageHeader size="bar" title={vettingQueue.label} />}>
      <EmptyState
        title="This record isn't available"
        headingLevel={2}
        primaryAction={
          <Link href={vettingQueue.paths.list} className={secondaryLink}>
            Back to {vettingQueue.label}
          </Link>
        }
      />
    </ShellPage>
  )
}
