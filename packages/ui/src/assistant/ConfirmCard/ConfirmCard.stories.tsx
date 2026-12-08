import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { ConfirmCard } from './ConfirmCard'

const meta: Meta<typeof ConfirmCard> = {
  title: 'Assistant/ConfirmCard',
  component: ConfirmCard,
  args: {
    heading: 'Confirm before Scout books',
    detail: '30-minute intro with Maya R. · Tue Dec 1, 9:30 am Pacific',
    confirmLabel: 'Book it',
    alternativeLabel: 'Pick another time',
    onConfirm: fn(),
    onAlternative: fn(),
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

type Story = StoryObj<typeof ConfirmCard>

export const Pending: Story = { args: { state: 'pending' } }

export const Confirmed: Story = {
  args: { state: 'confirmed', confirmedText: 'Booked. Maya will get the invite.' },
}

/** Board 23: the card ends with "Nothing was sent." */
export const Cancelled: Story = {
  args: {
    state: 'cancelled',
    cancelledHeading: 'Not booked',
    detail: 'Intro with Maya R. · Tue Dec 1, 9:30 am.',
  },
}
