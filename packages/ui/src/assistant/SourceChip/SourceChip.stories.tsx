import type { Meta, StoryObj } from '@storybook/react-vite'
import { SourceChip } from './SourceChip'

const meta: Meta<typeof SourceChip> = {
  title: 'Assistant/SourceChip',
  component: SourceChip,
  args: { label: 'Maya: case studies' },
}
export default meta

type Story = StoryObj<typeof SourceChip>

export const Link: Story = { args: { href: '#case-studies' } }
export const Plain: Story = {}
