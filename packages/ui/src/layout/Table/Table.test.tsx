import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { EmptyState } from '../../states/EmptyState/EmptyState'
import { Table } from './Table'
import type { TableColumn } from './Table'

type Row = { id: string; stage: string; result: string; notes: string; score: number }

const rows: Row[] = [
  { id: 'a', stage: 'Written exercise', result: 'Passed', notes: 'Clear and tidy.', score: 4 },
  { id: 'b', stage: 'Code review', result: 'Needs work', notes: 'Tests missing.', score: 2 },
]

const columns: TableColumn<Row>[] = [
  { key: 'stage', header: 'Stage', rowHeader: true },
  { key: 'result', header: 'Result' },
  { key: 'notes', header: 'Notes' },
  { key: 'score', header: 'Score', align: 'end' },
]

const getRowKey = (row: Row) => row.id

function renderTable(props: Partial<React.ComponentProps<typeof Table<Row>>> = {}) {
  return render(<Table caption="Evidence" columns={columns} rows={rows} getRowKey={getRowKey} {...props} />)
}

afterEach(() => vi.restoreAllMocks())

describe('Table', () => {
  it('renders table semantics: caption, column headers, row headers, cells', async () => {
    const { container } = renderTable()
    const table = screen.getByRole('table', { name: 'Evidence' })
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Stage',
      'Result',
      'Notes',
      'Score',
    ])
    for (const header of within(table).getAllByRole('columnheader')) expect(header).toHaveAttribute('scope', 'col')
    const rowHeaders = within(table).getAllByRole('rowheader')
    expect(rowHeaders.map((h) => h.textContent)).toEqual(['Written exercise', 'Code review'])
    for (const header of rowHeaders) expect(header).toHaveAttribute('scope', 'row')
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    expect(screen.getByRole('cell', { name: 'Passed' })).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '4' })).toBeInTheDocument()
    await expectNoAxeViolations(container)
  })

  it('has no rowheaders when no column sets rowHeader', () => {
    renderTable({ columns: columns.map((c) => ({ ...c, rowHeader: false })) })
    expect(screen.queryAllByRole('rowheader')).toHaveLength(0)
  })

  it('makes the region named by the caption and reachable with Tab', async () => {
    const user = userEvent.setup()
    renderTable()
    const region = screen.getByRole('region', { name: 'Evidence' })
    expect(region).toHaveAttribute('tabindex', '0')
    expect(region).toHaveClass('focus-ring', 'overflow-x-auto', 'border', 'border-line', 'bg-surface')
    await user.tab()
    expect(region).toHaveFocus()
  })

  it('is the containing block of its content, so visually hidden text inside cells cannot widen the page', () => {
    renderTable()
    // `sr-only` is position:absolute; without a positioned ancestor it escapes the overflow clip and widens the document.
    expect(screen.getByRole('region', { name: 'Evidence' })).toHaveClass('relative')
  })

  it('shows the caption by default and hides it visually with captionHidden', async () => {
    const { rerender, container } = renderTable()
    expect(screen.getByText('Evidence')).toHaveClass('text-app-small', 'font-medium', 'text-navy', 'text-left')
    expect(screen.getByText('Evidence')).not.toHaveClass('sr-only')
    rerender(
      <Table caption="Evidence" captionHidden columns={columns} rows={rows} getRowKey={getRowKey} />,
    )
    expect(screen.getByText('Evidence')).toHaveClass('sr-only')
    expect(screen.getByRole('table', { name: 'Evidence' })).toBeInTheDocument()
    await expectNoAxeViolations(container)
  })

  it('aligns by column', () => {
    renderTable()
    expect(screen.getByRole('columnheader', { name: 'Score' })).toHaveClass('text-right')
    expect(screen.getByRole('columnheader', { name: 'Stage' })).toHaveClass('text-left')
    expect(screen.getByRole('cell', { name: '4' })).toHaveClass('text-right')
    expect(screen.getByRole('cell', { name: 'Passed' })).toHaveClass('text-left')
    expect(screen.getAllByRole('rowheader')[0]).toHaveClass('text-left', 'font-medium', 'text-navy')
  })

  it('styles headers and cells with tokens and square corners', () => {
    const { container } = renderTable()
    expect(screen.getByRole('columnheader', { name: 'Result' })).toHaveClass('label-app', 'text-ink-faint', 'px-4', 'py-3')
    expect(screen.getByRole('cell', { name: 'Passed' })).toHaveClass('text-app-small', 'text-ink', 'px-4', 'py-3')
    expect(container.querySelector('tbody tr')).toHaveClass('border-b', 'border-line')
    expect(container.innerHTML).not.toMatch(/round(ed)/)
  })

  it('uses render for custom cells', () => {
    renderTable({
      columns: [
        { key: 'stage', header: 'Stage', rowHeader: true },
        { key: 'result', header: 'Result', render: (row) => <strong>{row.result.toUpperCase()}</strong> },
      ],
    })
    expect(screen.getByText('PASSED').tagName).toBe('STRONG')
  })

  it('shows loading: aria-busy, skeleton status text, caption kept, no rows', async () => {
    const { container } = renderTable({ loading: true })
    expect(screen.getByRole('region', { name: 'Evidence' })).toHaveAttribute('aria-busy', 'true')
    expect(await screen.findByText('Loading Evidence')).toHaveAttribute('role', 'status')
    expect(screen.getByText('Evidence', { selector: 'caption' })).toBeInTheDocument()
    expect(screen.queryByRole('cell')).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('is not aria-busy when it is not loading', () => {
    renderTable()
    expect(screen.getByRole('region')).not.toHaveAttribute('aria-busy')
  })

  it('shows the empty node when there are no rows', async () => {
    const { container } = renderTable({
      rows: [],
      empty: <EmptyState title="No evidence yet">Evidence appears here.</EmptyState>,
    })
    expect(screen.getByRole('heading', { name: 'No evidence yet' })).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Evidence' })).toBeInTheDocument()
    expect(screen.queryByRole('row')).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('shows one "Nothing to show yet." row spanning all columns when empty is not given', async () => {
    const { container } = renderTable({ rows: [] })
    const cell = screen.getByRole('cell', { name: 'Nothing to show yet.' })
    expect(cell).toHaveAttribute('colspan', '4')
    await expectNoAxeViolations(container)
  })

  it('renders nothing and reports an error when the caption is missing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = renderTable({ caption: '  ' })
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Table: caption is required'))
  })
})
