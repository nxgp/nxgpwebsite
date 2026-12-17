import type { Meta, StoryObj } from '@storybook/react-vite'
import { TierBadge } from './TierBadge'

const meta: Meta<typeof TierBadge> = { title: 'Basic/TierBadge', component: TierBadge }
export default meta

type Story = StoryObj<typeof TierBadge>

export const Verified: Story = { args: { tier: 'verified' } }
export const Certified: Story = { args: { tier: 'certified' } }
export const NxCore: Story = { args: { tier: 'core' } }

export const AllTiers: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-sp-8">
      <TierBadge tier="verified" />
      <TierBadge tier="certified" />
      <TierBadge tier="core" />
    </div>
  ),
}
