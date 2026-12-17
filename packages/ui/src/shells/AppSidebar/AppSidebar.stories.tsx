import type { Meta, StoryObj } from '@storybook/react-vite'
import { userEvent, within } from 'storybook/test'
import { AskScout } from '../../assistant/AskScout/AskScout'
import { AppSidebar } from './AppSidebar'

/** A simple Nx mark from token-coloured shapes. */
function NxMark() {
  return (
    <svg aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 24 24" className="shrink-0">
      <rect width="24" height="24" className="fill-accent" />
      <path d="M6 18V6l12 12V6" fill="none" strokeWidth="2" className="stroke-surface" />
    </svg>
  )
}

const developerBrand = (
  <a href="#home" className="focus-ring flex items-center gap-2">
    <NxMark />
    <span className="sr-only">Nx Growth Partners home</span>
  </a>
)

const opsBrand = (
  <div className="flex flex-col gap-1.5">
    <a href="#home" className="focus-ring flex items-center gap-2 self-start">
      <NxMark />
      <span className="sr-only">Nx Growth Partners home</span>
    </a>
    <span className="label-app text-peri">Nx Ops</span>
  </div>
)

const developerItems = [
  { label: 'Onboarding', href: '#onboarding', current: true },
  { label: 'Opportunities', href: '#opportunities' },
  { label: 'Profile', href: '#profile' },
  { label: 'Credentials', href: '#credentials' },
  { label: 'Engagements', href: '#engagements' },
  { label: 'Earnings', href: '#earnings', meta: 'Later' },
]

const opsItems = [
  { label: 'Vetting', href: '#vetting', current: true },
  { label: 'Profile review', href: '#profile-review' },
  { label: 'Briefs and shortlists', href: '#briefs' },
  { label: 'Placements', href: '#placements' },
  { label: 'Trust and safety', href: '#trust' },
]

const meta: Meta<typeof AppSidebar> = {
  title: 'Shells/AppSidebar',
  component: AppSidebar,
  parameters: { layout: 'fullscreen' },
  args: {
    tone: 'navy',
    brand: developerBrand,
    navLabel: 'Developer app',
    navItems: developerItems,
    launcher: <AskScout variant="dark" />,
    footer: (
      <>
        Questions about vetting? <a href="#contact">Contact vetting</a>
      </>
    ),
  },
}
export default meta

type Story = StoryObj<typeof AppSidebar>

const opsArgs = {
  tone: 'ops',
  brand: opsBrand,
  navLabel: 'Ops',
  navItems: opsItems,
  footer: undefined,
} as const

const openMenu: Story['play'] = async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: 'Menu' }))
}

/** Board 07: the navy developer sidebar, a 250px column from 1024px. Resize to see the top bar. */
export const DeveloperNavy: Story = {
  render: (args) => (
    <div className="h-[640px] overflow-hidden">
      <AppSidebar {...args} />
    </div>
  ),
}

/** Board 08: the black Nx Ops sidebar, a 215px column from 1024px. */
export const OpsBlack: Story = {
  args: opsArgs,
  render: (args) => (
    <div className="h-[640px] overflow-hidden">
      <AppSidebar {...args} />
    </div>
  ),
}

/** 360px: brand, the Ask Scout launcher and the Menu button. */
export const DeveloperPhone: Story = {
  globals: { viewport: { value: 'w360', isRotated: false } },
}

export const OpsPhone: Story = {
  args: opsArgs,
  globals: { viewport: { value: 'w360', isRotated: false } },
}

/** 360px with the Menu open: the navigation, then the footer. */
export const PhoneMenuOpen: Story = {
  globals: { viewport: { value: 'w360', isRotated: false } },
  play: openMenu,
}

export const OpsPhoneMenuOpen: Story = {
  args: opsArgs,
  globals: { viewport: { value: 'w360', isRotated: false } },
  play: openMenu,
}
