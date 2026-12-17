import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { ScoutUnavailable } from './ScoutUnavailable'

const meta: Meta<typeof ScoutUnavailable> = {
  title: 'States/ScoutUnavailable',
  component: ScoutUnavailable,
  decorators: [
    (Story) => (
      <div className="max-w-md">
        <Story />
      </div>
    ),
  ],
}
export default meta

type Story = StoryObj<typeof ScoutUnavailable>

/** Board 23: with a retry button. */
export const WithRetry: Story = { args: { onRetry: fn() } }

/** No `onRetry`, so no button. */
export const NoRetry: Story = {}

/** For a place with no drafts to save, such as the Scout dialog: override the body. */
export const CustomBody: Story = {
  args: { children: 'Everything else on this page still works.', onRetry: fn() },
}
