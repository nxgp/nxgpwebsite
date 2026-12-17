import type { Meta, StoryObj } from '@storybook/react-vite'
import { AIDraftLabel } from './AIDraftLabel'

const meta: Meta<typeof AIDraftLabel> = {
  title: 'Assistant/AIDraftLabel',
  component: AIDraftLabel,
  args: { children: 'Scout draft, checked by NXGP' },
}
export default meta

type Story = StoryObj<typeof AIDraftLabel>

export const Accent: Story = { args: { tone: 'accent' } }
export const Ok: Story = { args: { tone: 'ok', children: 'Fits you · Scout' } }
/** On navy or black panels, where accent text fails contrast. */
export const PeriOnDark: Story = {
  args: { tone: 'peri', children: 'Scout summary of your briefs' },
  decorators: [
    (Story) => (
      <div className="bg-navy p-sp-16">
        <Story />
      </div>
    ),
  ],
}

/** The three labels shown on the kit board. */
export const Variants: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-sp-16">
      <AIDraftLabel>Scout draft, checked by NXGP</AIDraftLabel>
      <AIDraftLabel>Scout summary of the recording</AIDraftLabel>
      <AIDraftLabel tone="ok">Fits you · Scout</AIDraftLabel>
    </div>
  ),
}
