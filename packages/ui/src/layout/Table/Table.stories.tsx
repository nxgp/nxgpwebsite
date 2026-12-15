import type { Meta, StoryObj } from '@storybook/react-vite'
import { Button } from '../../basic/Button/Button'
import { StatusPill } from '../../basic/StatusPill/StatusPill'
import type { Status } from '../../basic/StatusPill/StatusPill'
import { EmptyState } from '../../states/EmptyState/EmptyState'
import { Table } from './Table'
import type { TableColumn } from './Table'

type Evidence = { id: string; stage: string; result: string; status: Status; notes: string; link: string }

const evidence: Evidence[] = [
  { id: '1', stage: 'Written exercise', result: 'Passed', status: 'ok', notes: 'Clear structure and sensible trade-offs.', link: 'Open' },
  { id: '2', stage: 'Code review', result: 'Needs work', status: 'warn', notes: 'Error handling is thin in two modules.', link: 'Open' },
  { id: '3', stage: 'Live session', result: 'Passed', status: 'ok', notes: 'Explained the approach well.', link: 'Open' },
  { id: '4', stage: 'References', result: 'Pending', status: 'neutral', notes: 'Waiting on one reply.', link: 'Open' },
]

const columns: TableColumn<Evidence>[] = [
  { key: 'stage', header: 'Stage', rowHeader: true },
  { key: 'result', header: 'Result', render: (row) => <StatusPill status={row.status}>{row.result}</StatusPill> },
  { key: 'notes', header: 'Notes', className: 'text-ink-soft' },
  {
    key: 'link',
    header: 'Evidence',
    render: (row) => (
      <a href="#evidence" className="focus-ring font-medium text-accent hover:text-navy">
        {row.link}
        <span className="sr-only"> for {row.stage}</span>
      </a>
    ),
  },
]

const meta: Meta<typeof Table<Evidence>> = {
  title: 'Layout/Table',
  component: Table,
  args: { caption: 'Evidence', columns, rows: evidence, getRowKey: (row) => row.id },
}
export default meta

type Story = StoryObj<typeof Table<Evidence>>

/** Board 08: the evidence table. */
export const Default: Story = {}

/** Screen readers still hear the caption. */
export const CaptionHidden: Story = { args: { captionHidden: true } }

type Wide = { id: string; [column: string]: string }

const wideColumns: TableColumn<Wide>[] = [
  { key: 'name', header: 'Name', rowHeader: true },
  ...['Role', 'Location', 'Stack', 'Availability', 'Stage', 'Reviewer', 'Updated'].map((header) => ({
    key: header.toLowerCase(),
    header,
  })),
]

const wideRows: Wide[] = ['A', 'B', 'C'].map((letter) => ({
  id: letter,
  name: `Example person ${letter}`,
  role: 'Mobile developer',
  location: 'Example city',
  stack: 'Example stack, another example',
  availability: 'Example availability',
  stage: 'Written exercise',
  reviewer: 'Example reviewer',
  updated: 'Example date',
}))

/** Wide content scrolls inside the region; the page does not. Focus the region to scroll by keyboard. */
export const WideScrolls: StoryObj<typeof Table<Wide>> = {
  globals: { viewport: { value: 'w360', isRotated: false } },
  args: { caption: 'People', columns: wideColumns, rows: wideRows, getRowKey: (row) => row.id },
}

export const Loading: Story = { args: { loading: true } }

export const Empty: Story = {
  args: {
    rows: [],
    empty: (
      <EmptyState
        title="No evidence yet"
        secondaryAction={<Button variant="secondary">Back to the list</Button>}
      >
        Evidence appears here once a stage is recorded.
      </EmptyState>
    ),
  },
}

/** No `empty` node: one row that says there is nothing to show. */
export const EmptyDefault: Story = { args: { rows: [] } }
