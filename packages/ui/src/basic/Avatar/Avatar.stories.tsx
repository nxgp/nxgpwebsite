import type { Meta, StoryObj } from '@storybook/react-vite'
import { Avatar } from './Avatar'

const meta: Meta<typeof Avatar> = {
  title: 'Basic/Avatar',
  component: Avatar,
  args: { name: 'Maya R.' },
}
export default meta

type Story = StoryObj<typeof Avatar>

export const Wash: Story = { args: { tone: 'wash' } }
export const Navy: Story = { args: { tone: 'navy', name: 'Tomas A.', initials: 'T' } }
export const Size32: Story = { args: { size: 32 } }
export const Size40: Story = { args: { size: 40 } }
export const Size48: Story = { args: { size: 48 } }
/** Hidden from assistive tech because the name is shown beside it. */
export const Decorative: Story = {
  render: () => (
    <div className="flex items-center gap-sp-8">
      <Avatar name="Maya R." decorative />
      <span className="text-app-small text-ink">Maya R.</span>
    </div>
  ),
}

export const AllSizes: Story = {
  render: () => (
    <div className="flex items-center gap-sp-12">
      <Avatar name="Maya R." size={32} />
      <Avatar name="Maya R." size={40} />
      <Avatar name="Maya R." size={48} />
      <Avatar name="Tomas A." size={32} tone="navy" initials="T" />
      <Avatar name="Tomas A." size={40} tone="navy" />
      <Avatar name="Tomas A." size={48} tone="navy" />
    </div>
  ),
}
