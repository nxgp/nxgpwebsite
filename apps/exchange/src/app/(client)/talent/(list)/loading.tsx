import { ShellPage } from '../../../../shells/ShellPage'
import { ShellLoading } from '../../../../shells/ShellStates'

export default function Loading() {
  return (
    <ShellPage kind="client">
      <ShellLoading label="developers" />
    </ShellPage>
  )
}
