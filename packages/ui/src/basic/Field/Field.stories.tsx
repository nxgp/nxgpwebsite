import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Field } from './Field'

const meta: Meta<typeof Field> = {
  title: 'Basic/Field',
  component: Field,
  args: { label: 'Display name', onChange: fn() },
  decorators: [
    (Story) => (
      <div className="max-w-sm">
        <Story />
      </div>
    ),
  ],
}
export default meta

type Story = StoryObj<typeof Field>

export const Default: Story = { args: { defaultValue: '' } }
export const WithHelp: Story = {
  args: { defaultValue: 'Maya R.', help: 'Shown on your profile.' },
}
/** Help in the ok tone, for good news. */
export const HelpOk: Story = {
  args: { defaultValue: 'Maya R.', help: 'That name is available.', helpTone: 'ok' },
}
/** The error replaces the help, gets a danger border, and says how to fix the problem. */
export const WithError: Story = {
  args: {
    defaultValue: 'M',
    help: 'Shown on your profile.',
    error: 'Use 2 to 40 characters.',
  },
}
export const Multiline: Story = {
  args: {
    label: 'Design note',
    multiline: true,
    defaultValue: '',
    help: 'What you chose and why.',
  },
}
export const Required: Story = { args: { required: true, defaultValue: '' } }
export const Disabled: Story = { args: { disabled: true, defaultValue: 'Maya R.' } }
