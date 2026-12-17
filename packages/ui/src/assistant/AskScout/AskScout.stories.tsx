import type { Meta, StoryObj } from '@storybook/react-vite'
import { AskScout } from './AskScout'

const meta: Meta<typeof AskScout> = {
  title: 'Assistant/AskScout',
  component: AskScout,
  args: { variant: 'light' },
}
export default meta

type Story = StoryObj<typeof AskScout>

/** Client header (boards 13 and 22). */
export const Light: Story = {
  render: (args) => (
    <div className="flex items-center justify-end border-b border-line bg-surface px-7 py-3">
      <AskScout {...args} variant="light" />
    </div>
  ),
}

/** Navy sidebar and black Ops sidebar. */
export const Dark: Story = {
  render: (args) => (
    <div className="flex flex-wrap gap-sp-16">
      <div className="w-64 bg-navy p-6">
        <AskScout {...args} variant="dark" />
      </div>
      <div className="w-64 bg-ops p-6">
        <AskScout {...args} variant="dark" />
      </div>
    </div>
  ),
}

export const WithContext: Story = {
  args: { context: 'Brief for a mobile app' },
}

/** Below 640px only the S mark shows, as a 44 by 44 target. Shown at 360px. */
export const Compact: Story = {
  args: { compact: true },
  globals: { viewport: { value: 'w360', isRotated: false } },
  render: (args) => (
    <div className="flex items-center justify-end border-b border-line bg-surface px-4 py-3">
      <AskScout {...args} variant="light" />
    </div>
  ),
}
