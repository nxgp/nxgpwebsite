import type { Meta, StoryObj } from '@storybook/react-vite'
import { StatusPill } from './StatusPill'

const meta: Meta<typeof StatusPill> = { title: 'Basic/StatusPill', component: StatusPill }
export default meta

type Story = StoryObj<typeof StatusPill>

export const Ok: Story = { args: { status: 'ok', children: 'Shortlist ready' } }
export const Warn: Story = { args: { status: 'warn', children: 'Waiting for you' } }
export const Info: Story = { args: { status: 'info', children: 'In review' } }
export const Neutral: Story = { args: { status: 'neutral', children: 'Completed' } }
export const Danger: Story = { args: { status: 'danger', children: 'Needs a fix' } }

export const AllStatuses: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-sp-8">
      <StatusPill status="ok">Shortlist ready</StatusPill>
      <StatusPill status="warn">Waiting for you</StatusPill>
      <StatusPill status="info">In review</StatusPill>
      <StatusPill status="neutral">Completed</StatusPill>
      <StatusPill status="danger">Needs a fix</StatusPill>
    </div>
  ),
}
