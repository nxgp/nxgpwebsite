import type { Meta, StoryObj } from '@storybook/react-vite'
import { Skeleton } from './Skeleton'

const meta: Meta<typeof Skeleton> = {
  title: 'States/Skeleton',
  component: Skeleton,
  args: { variant: 'profile', label: 'profile' },
  decorators: [
    (Story) => (
      <div className="max-w-md">
        <Story />
      </div>
    ),
  ],
}
export default meta

type Story = StoryObj<typeof Skeleton>

/** Board 23: any list or profile. A square, two lines, then three lines. */
export const Profile: Story = {}

/** Rows of a square and two lines. */
export const List: Story = { args: { variant: 'list', label: 'shortlist' } }
