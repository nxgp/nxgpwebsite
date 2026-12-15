import type { Meta, StoryObj } from '@storybook/react-vite'
import { userEvent, within } from 'storybook/test'
import { AskScout } from '../../assistant/AskScout/AskScout'
import { Avatar } from '../../basic/Avatar/Avatar'
import { Button } from '../../basic/Button/Button'
import { AppTopHeader } from './AppTopHeader'

/** A simple Nx mark from token-coloured shapes, then the product label. Board 13. */
const brand = (
  <a href="#home" className="focus-ring flex items-center gap-2 sm:gap-3">
    <svg aria-hidden="true" focusable="false" width="24" height="24" viewBox="0 0 24 24" className="shrink-0">
      <rect width="24" height="24" className="fill-navy" />
      <path d="M6 18V6l12 12V6" fill="none" strokeWidth="2" className="stroke-bg" />
      <rect x="17" y="17" width="3" height="3" className="fill-accent" />
    </svg>
    <span className="sr-only">Nx Growth Partners home</span>
    <span className="label-app border-l border-hairline pl-2 text-accent sm:pl-3">Exchange</span>
  </a>
)

const navItems = [
  { label: 'Home', href: '#home', current: true },
  { label: 'Talent', href: '#talent' },
  { label: 'Software', href: '#software' },
  { label: 'How vetting works', href: '#vetting' },
]

const meta: Meta<typeof AppTopHeader> = {
  title: 'Shells/AppTopHeader',
  component: AppTopHeader,
  parameters: { layout: 'fullscreen' },
  args: {
    brand,
    navLabel: 'Exchange',
    navItems,
    actions: <AskScout variant="light" compact />,
    menuActions: (
      <>
        <Button href="#">New brief</Button>
        <Avatar name="Preview account" size={32} tone="navy" />
      </>
    ),
  },
}
export default meta

type Story = StoryObj<typeof AppTopHeader>

/** Board 13: one row from 1024px. Resize the canvas to see the Menu below that. */
export const Default: Story = {}

/** 360px: brand, the S mark of Ask Scout and the Menu button. No sideways scroll. */
export const Phone: Story = {
  globals: { viewport: { value: 'w360', isRotated: false } },
}

/** 360px with the Menu open: the navigation, then New brief and the account. */
export const PhoneMenuOpen: Story = {
  globals: { viewport: { value: 'w360', isRotated: false } },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Menu' }))
  },
}

/** 768px still uses the Menu: the one-row header starts at 1024px. */
export const Tablet: Story = {
  globals: { viewport: { value: 'w768', isRotated: false } },
}
