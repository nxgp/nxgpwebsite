import type { Meta, StoryObj } from '@storybook/react-vite'
import { AskScout } from '../assistant/AskScout/AskScout'
import { Avatar } from '../basic/Avatar/Avatar'
import { Button } from '../basic/Button/Button'
import { StatusPill } from '../basic/StatusPill/StatusPill'
import type { Status } from '../basic/StatusPill/StatusPill'
import { PageHeader } from '../layout/PageHeader/PageHeader'
import { Table } from '../layout/Table/Table'
import type { TableColumn } from '../layout/Table/Table'
import { AppSidebar } from './AppSidebar/AppSidebar'
import { AppTopHeader } from './AppTopHeader/AppTopHeader'

type Row = { id: string; name: string; stage: string; status: Status; note: string }

const rows: Row[] = [
  { id: '1', name: 'Mobile app brief', stage: 'Drafting', status: 'neutral', note: 'Example row with neutral text.' },
  { id: '2', name: 'Data platform review', stage: 'In review', status: 'warn', note: 'Another example row for width checks.' },
  { id: '3', name: 'Design system audit', stage: 'Complete', status: 'ok', note: 'A third example row, fictional.' },
]

const columns: TableColumn<Row>[] = [
  { key: 'name', header: 'Name', rowHeader: true },
  { key: 'stage', header: 'Stage', render: (row) => <StatusPill status={row.status}>{row.stage}</StatusPill> },
  { key: 'note', header: 'Notes', className: 'text-ink-soft' },
]

function SampleTable({ caption }: { caption: string }) {
  return <Table caption={caption} columns={columns} rows={rows} getRowKey={(row) => row.id} />
}

const meta: Meta = {
  title: 'Shells/App frames',
  parameters: { layout: 'fullscreen' },
}
export default meta

type Story = StoryObj

const clientBrand = (
  <a href="#home" className="focus-ring flex items-center gap-2 sm:gap-3">
    <svg aria-hidden="true" focusable="false" width="24" height="24" viewBox="0 0 24 24" className="shrink-0">
      <rect width="24" height="24" className="fill-navy" />
      <path d="M6 18V6l12 12V6" fill="none" strokeWidth="2" className="stroke-bg" />
    </svg>
    <span className="sr-only">Nx Growth Partners home</span>
    <span className="label-app border-l border-hairline pl-2 text-accent sm:pl-3">Exchange</span>
  </a>
)

const mark = (
  <svg aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 24 24" className="shrink-0">
    <rect width="24" height="24" className="fill-accent" />
    <path d="M6 18V6l12 12V6" fill="none" strokeWidth="2" className="stroke-surface" />
  </svg>
)

/** Client: the top header, then the page. Check 360, 768, 1024 and 1440. */
export const Client: Story = {
  render: () => (
    <div className="min-h-dvh bg-bg">
      <AppTopHeader
        brand={clientBrand}
        navLabel="Exchange"
        navItems={[
          { label: 'Home', href: '#home', current: true },
          { label: 'Talent', href: '#talent' },
          { label: 'Software', href: '#software' },
          { label: 'How vetting works', href: '#vetting' },
        ]}
        actions={<AskScout variant="light" compact />}
        menuActions={
          <>
            <Button href="#">New brief</Button>
            <Avatar name="Preview account" size={32} tone="navy" />
          </>
        }
      />
      <main id="content" tabIndex={-1} className="flex flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
        <PageHeader
          title="Home"
          description="Example page text, neutral and fictional."
          actions={<Button variant="secondary">Example action</Button>}
        />
        <SampleTable caption="Recent briefs" />
      </main>
    </div>
  ),
}

/** Developer: the navy sidebar beside the page. */
export const Developer: Story = {
  render: () => (
    <div className="min-h-dvh bg-bg lg:flex">
      <AppSidebar
        tone="navy"
        brand={
          <a href="#home" className="focus-ring flex items-center gap-2">
            {mark}
            <span className="sr-only">Nx Growth Partners home</span>
          </a>
        }
        navLabel="Developer app"
        navItems={[
          { label: 'Onboarding', href: '#onboarding', current: true },
          { label: 'Opportunities', href: '#opportunities' },
          { label: 'Profile', href: '#profile' },
          { label: 'Credentials', href: '#credentials' },
          { label: 'Engagements', href: '#engagements' },
          { label: 'Earnings', href: '#earnings', meta: 'Later' },
        ]}
        launcher={<AskScout variant="dark" />}
        footer={
          <>
            Questions about vetting? <a href="#contact">Contact vetting</a>
          </>
        }
      />
      <main id="content" tabIndex={-1} className="flex min-w-0 flex-1 flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
        <PageHeader title="Onboarding" description="Example page text, neutral and fictional." />
        <SampleTable caption="Onboarding steps" />
      </main>
    </div>
  ),
}

/** Nx Ops: the black sidebar beside the page, with the white bar heading. */
export const Ops: Story = {
  render: () => (
    <div className="min-h-dvh bg-bg lg:flex">
      <AppSidebar
        tone="ops"
        brand={
          <div className="flex flex-col gap-1.5">
            <a href="#home" className="focus-ring flex items-center gap-2 self-start">
              {mark}
              <span className="sr-only">Nx Growth Partners home</span>
            </a>
            <span className="label-app text-peri">Nx Ops</span>
          </div>
        }
        navLabel="Ops"
        navItems={[
          { label: 'Vetting', href: '#vetting', current: true },
          { label: 'Profile review', href: '#profile-review' },
          { label: 'Briefs and shortlists', href: '#briefs' },
          { label: 'Placements', href: '#placements' },
          { label: 'Trust and safety', href: '#trust' },
        ]}
        launcher={<AskScout variant="dark" />}
      />
      <main id="content" tabIndex={-1} className="min-w-0 flex-1">
        <PageHeader size="bar" title="Vetting" meta="Example meta text" actions={<Button size="sm">Example action</Button>} />
        <div className="px-4 py-6 sm:px-6 lg:px-8">
          <SampleTable caption="Vetting evidence" />
        </div>
      </main>
    </div>
  ),
}
