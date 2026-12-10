import type { Meta, StoryObj } from '@storybook/react-vite'
import { PassportRow } from './PassportRow'

const meta: Meta<typeof PassportRow> = {
  title: 'Passport/PassportRow',
  component: PassportRow,
  args: {
    title: 'Build challenge · Mobile',
    subtitle: 'Offline sync, hidden tests',
    score: 88,
    passLine: 70,
    evidence: { href: '#replay', label: 'Replay' },
  },
  decorators: [
    (Story) => (
      <div className="max-w-3xl">
        <Story />
      </div>
    ),
  ],
}
export default meta

type Story = StoryObj<typeof PassportRow>

/** Bar = score, tick = pass line. This score is past the line. */
export const Default: Story = {}
export const BelowPassLine: Story = { args: { score: 54 } }
export const LongTitle: Story = {
  args: {
    title: 'Build challenge · Mobile · Offline appointment sync with conflict handling',
    subtitle: 'Offline sync, hidden tests, and a written design note for the reviewers',
  },
}
/** With no evidence link the component renders nothing: no evidence, no row. */
export const NoEvidence: Story = {
  args: { evidence: { href: '', label: 'Replay' } },
  render: (args) => (
    <div className="flex flex-col gap-2">
      <span className="text-app-small text-ink-soft">
        The row below has no evidence link, so nothing is rendered between these two lines.
      </span>
      <PassportRow {...args} />
      <span className="text-app-small text-ink-soft">End of example.</span>
    </div>
  ),
}
