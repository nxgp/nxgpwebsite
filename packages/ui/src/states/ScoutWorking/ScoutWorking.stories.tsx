import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { ScoutWorking } from './ScoutWorking'

const meta: Meta<typeof ScoutWorking> = {
  title: 'States/ScoutWorking',
  component: ScoutWorking,
  args: {
    title: 'Scout is building your shortlist',
    onStop: fn(),
    steps: [
      { label: 'Read your brief and call notes', state: 'done' },
      { label: 'Filtered published Mobile developers', state: 'done' },
      { label: 'Checking availability and overlap', state: 'current' },
      { label: 'Write why each person fits', state: 'pending' },
    ],
  },
  decorators: [
    (Story) => (
      <div className="max-w-md">
        <Story />
      </div>
    ),
  ],
}
export default meta

type Story = StoryObj<typeof ScoutWorking>

/** Board 23: two steps done, one in progress, one to come. */
export const Midway: Story = {}

export const JustStarted: Story = {
  args: {
    steps: [
      { label: 'Reading your brief and call notes', state: 'current' },
      { label: 'Filter published Mobile developers', state: 'pending' },
      { label: 'Check availability and overlap', state: 'pending' },
      { label: 'Write why each person fits', state: 'pending' },
    ],
  },
}

export const CustomStopLabel: Story = { args: { stopLabel: 'Stop and keep what you have' } }
