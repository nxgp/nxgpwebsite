import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Button } from './Button'

const meta: Meta<typeof Button> = {
  title: 'Basic/Button',
  component: Button,
  args: { children: 'Save changes', onClick: fn() },
}
export default meta

type Story = StoryObj<typeof Button>

export const Primary: Story = { args: { variant: 'primary', children: 'Primary' } }
export const Secondary: Story = { args: { variant: 'secondary', children: 'Secondary' } }
export const Text: Story = { args: { variant: 'text', children: 'Text' } }
export const Disabled: Story = { args: { disabled: true, children: 'Disabled' } }
export const AsLink: Story = { args: { href: '#next', children: 'Continue' } }
export const DisabledLink: Story = { args: { href: '#next', disabled: true, children: 'Continue' } }
export const Small: Story = { args: { size: 'sm', children: 'Book it' } }
export const SmallSecondary: Story = {
  args: { size: 'sm', variant: 'secondary', children: 'Pick another time' },
}

export const AllVariants: Story = {
  render: () => (
    <div className="flex flex-col gap-sp-16">
      <div className="flex flex-wrap items-center gap-sp-12">
        <Button variant="primary">Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="text">Text</Button>
        <Button disabled>Disabled</Button>
      </div>
      <div className="flex flex-wrap items-center gap-sp-12">
        <Button size="sm" variant="primary">
          Primary
        </Button>
        <Button size="sm" variant="secondary">
          Secondary
        </Button>
        <Button size="sm" variant="text">
          Text
        </Button>
        <Button size="sm" disabled>
          Disabled
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-sp-12">
        <Button href="#next">Link</Button>
        <Button href="#next" variant="secondary">
          Link
        </Button>
        <Button href="#next" disabled>
          Disabled link
        </Button>
      </div>
    </div>
  ),
}
