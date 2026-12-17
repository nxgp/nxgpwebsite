import type { Meta, StoryObj } from '@storybook/react-vite'
import { DraftingStatus } from './DraftingStatus'

const meta: Meta<typeof DraftingStatus> = {
  title: 'States/DraftingStatus',
  component: DraftingStatus,
  args: { title: 'Turning your description into requirements' },
  decorators: [
    (Story) => (
      <div className="max-w-md">
        <Story />
      </div>
    ),
  ],
}
export default meta

type Story = StoryObj<typeof DraftingStatus>

/** No progress given, so no bar: the component never invents one. */
export const Default: Story = {}

/** Board 23: brief form, with a determinate bar. Only when the caller knows the progress. */
export const WithProgress: Story = { args: { progress: 60 } }

export const CustomText: Story = { args: { children: 'Scout is reading your notes. Nothing is sent yet.' } }
