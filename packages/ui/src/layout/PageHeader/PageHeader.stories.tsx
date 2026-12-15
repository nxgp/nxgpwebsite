import type { Meta, StoryObj } from '@storybook/react-vite'
import { Button } from '../../basic/Button/Button'
import { PageHeader } from './PageHeader'

const meta: Meta<typeof PageHeader> = {
  title: 'Layout/PageHeader',
  component: PageHeader,
  args: {
    title: 'Placements',
    description: 'Who is working with whom.',
  },
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="p-6">
        <Story />
      </div>
    ),
  ],
}
export default meta

type Story = StoryObj<typeof PageHeader>

export const Page: Story = {}

export const PageWithEyebrowAndActions: Story = {
  args: {
    eyebrow: 'Nx Ops',
    actions: (
      <>
        <Button>Record placement</Button>
        <Button variant="secondary">Export</Button>
      </>
    ),
  },
}

/** Boards 08 and 20: the white bar at the top of an Ops page. */
export const Bar: Story = {
  args: { size: 'bar' },
  decorators: [
    (Story) => (
      <div className="-m-6">
        <Story />
      </div>
    ),
  ],
}

export const BarWithMeta: Story = {
  args: { size: 'bar', meta: 'Updated just now' },
  decorators: Bar.decorators,
}

export const Narrow: Story = {
  globals: { viewport: { value: 'w360', isRotated: false } },
  args: {
    eyebrow: 'Nx Ops',
    meta: 'Updated just now',
    actions: (
      <>
        <Button>Record placement</Button>
        <Button variant="secondary">Export</Button>
      </>
    ),
  },
}
