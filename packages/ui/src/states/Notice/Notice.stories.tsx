import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Button } from '../../basic/Button/Button'
import { Notice } from './Notice'

const meta: Meta<typeof Notice> = {
  title: 'States/Notice',
  component: Notice,
  args: { tone: 'info', children: 'Status word first. Then the rest of the sentence.' },
  decorators: [
    (Story) => (
      <div className="max-w-md">
        <Story />
      </div>
    ),
  ],
}
export default meta

type Story = StoryObj<typeof Notice>

/** Board 23: developer, profile in review. */
export const InReview: Story = {
  args: {
    tone: 'warn',
    children: 'In review. Clients see your last approved profile until NXGP approves these changes.',
  },
}

/** Board 23: client, shared without an account. */
export const PrivateLink: Story = {
  args: {
    tone: 'info',
    children:
      "You're viewing a private link. Your answers go to NXGP. Sign in to keep this shortlist with your company's briefs.",
    action: (
      <Button variant="secondary" onClick={fn()}>
        Sign in
      </Button>
    ),
  },
}
