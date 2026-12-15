import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { Button } from '../../basic/Button/Button'
import { ScoutDialog } from './ScoutDialog'
import type { ScoutDialogProps } from './ScoutDialog'

const meta: Meta<typeof ScoutDialog> = {
  title: 'Assistant/ScoutDialog',
  component: ScoutDialog,
  args: { open: true, onClose: () => {} },
}
export default meta

type Story = StoryObj<typeof ScoutDialog>

/** Owns the open state, so the stories can close and reopen the dialog. */
function Demo(props: Omit<ScoutDialogProps, 'open' | 'onClose'>) {
  const [open, setOpen] = useState(true)
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open Scout</Button>
      <ScoutDialog {...props} open={open} onClose={() => setOpen(false)} />
    </>
  )
}

/** Screen 21. The body is the "unavailable" stub until Scout itself is built. */
export const Default: Story = { render: () => <Demo /> }

export const WithContext: Story = { render: () => <Demo context="Brief for a mobile app" /> }

export const CustomBody: Story = {
  render: () => (
    <Demo context="Example page">
      <p className="m-0 text-app-small text-ink">Neutral example text in the body of the panel.</p>
    </Demo>
  ),
}

/** Full screen on phones. */
export const Phone: Story = {
  globals: { viewport: { value: 'w360', isRotated: false } },
  render: () => <Demo context="Brief for a mobile app" />,
}
