import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Button } from '../../basic/Button/Button'
import { ErrorState } from './ErrorState'

const meta: Meta<typeof ErrorState> = {
  title: 'States/ErrorState',
  component: ErrorState,
  args: { title: 'Something went wrong', children: 'One sentence that says why and what to do.' },
  decorators: [
    (Story) => (
      <div className="max-w-md">
        <Story />
      </div>
    ),
  ],
}
export default meta

type Story = StoryObj<typeof ErrorState>

/** Board 23: shortlist link, expired or revoked. The navy border is the `emphasis` tone. */
export const ExpiredLink: Story = {
  args: {
    tone: 'emphasis',
    title: 'This shortlist link expired on Dec 14',
    children: 'The developers may have taken other work since. Ask NXGP for a fresh shortlist.',
    primaryAction: <Button onClick={fn()}>Ask for a new link</Button>,
  },
}

/** Board 23: profile no longer available. */
export const NotAvailable: Story = {
  args: {
    title: "This profile isn't available",
    children: 'The developer may be paused or fully booked. Scout can suggest similar people.',
    primaryAction: <Button onClick={fn()}>See similar developers</Button>,
  },
}

/** Board 23: save failed. `warn` tone, and `live` so screen readers hear it at once. */
export const SaveFailed: Story = {
  args: {
    tone: 'warn',
    live: true,
    title: "We couldn't save your profile",
    children: 'Your changes are kept on this device. Check your connection and try again.',
    primaryAction: <Button onClick={fn()}>Try again</Button>,
  },
}

/** Board 23: identity check, not verified. */
export const IdentityNotVerified: Story = {
  args: {
    title: "We couldn't verify your ID",
    children:
      'The photo was too blurry to read. You can try once more now; if it fails again, our team will look at it with you.',
    primaryAction: <Button onClick={fn()}>Try again</Button>,
    secondaryAction: (
      <Button variant="secondary" onClick={fn()}>
        Contact vetting
      </Button>
    ),
  },
}
