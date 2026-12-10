import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { ScoutLauncher } from './ScoutLauncher'

const meta: Meta<typeof ScoutLauncher> = {
  title: 'Assistant/ScoutLauncher',
  component: ScoutLauncher,
  args: { variant: 'light', onClick: fn() },
}
export default meta

type Story = StoryObj<typeof ScoutLauncher>

/** Client header (boards 13 and 22). */
export const Light: Story = { args: { variant: 'light' } }

/** Navy sidebar (boards 07 and 22) and black Ops sidebar (board 08). */
export const Dark: Story = {
  args: { variant: 'dark' },
  render: (args) => (
    <div className="flex flex-wrap gap-sp-16">
      <div className="w-64 bg-navy p-2.5">
        <ScoutLauncher {...args} />
      </div>
      <div className="w-64 bg-ops p-2.5">
        <ScoutLauncher {...args} />
      </div>
    </div>
  ),
}

export const AsLink: Story = { args: { variant: 'light', href: '#scout' } }

/** The owner of the dialog passes aria-expanded and aria-controls. */
export const Expanded: Story = {
  args: { variant: 'light', 'aria-expanded': true, 'aria-controls': 'scout-dialog' },
}
