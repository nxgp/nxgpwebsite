import { BriefFlow } from '../../../../briefs/BriefFlow'
import { ShellPage } from '../../../../shells/ShellPage'

// The brief form preview (NXGP-42). Nothing is saved or sent: answers stay in the browser's
// memory. This static route wins over the client shell's [page] placeholder.
export default function Page() {
  return (
    <ShellPage kind="client">
      <BriefFlow />
    </ShellPage>
  )
}
