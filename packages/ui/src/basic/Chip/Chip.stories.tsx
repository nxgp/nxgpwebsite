import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Chip } from './Chip'

const meta: Meta<typeof Chip> = { title: 'Basic/Chip', component: Chip }
export default meta

type Story = StoryObj<typeof Chip>

export const Default: Story = { args: { variant: 'default', label: 'Expo' } }
export const Verified: Story = { args: { variant: 'verified', label: 'React Native' } }
/** A filter set by Scout, shown as plain text. */
export const Filter: Story = { args: { variant: 'filter', label: 'TypeScript' } }
/** A filter set by Scout that the person can edit or remove. */
export const FilterEditableRemovable: Story = {
  args: { variant: 'filter', label: 'Overlaps your time zone', onEdit: fn(), onRemove: fn() },
}
export const FilterEditable: Story = {
  args: { variant: 'filter', label: 'Overlaps your time zone', onEdit: fn() },
}
export const FilterRemovable: Story = {
  args: { variant: 'filter', label: 'TypeScript', onRemove: fn() },
}

export const AllVariants: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-sp-8">
      <Chip label="Expo" />
      <Chip variant="verified" label="React Native" />
      <Chip variant="filter" label="TypeScript" />
      <Chip variant="filter" label="Overlaps your time zone" onEdit={fn()} onRemove={fn()} />
    </div>
  ),
}
