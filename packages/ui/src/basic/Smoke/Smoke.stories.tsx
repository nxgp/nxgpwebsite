import type { Meta, StoryObj } from '@storybook/react-vite'
import { Smoke } from './Smoke'

const meta: Meta<typeof Smoke> = { title: 'Placeholder/Smoke', component: Smoke }
export default meta

type Story = StoryObj<typeof Smoke>

export const Default: Story = { args: { label: 'Smoke' } }
export const Ok: Story = { args: { label: 'Smoke', tone: 'ok' } }
