import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button } from '../../basic/Button/Button'
import { expectNoAxeViolations } from '../../test/axe'
import { PageHeader } from './PageHeader'

afterEach(() => vi.restoreAllMocks())

describe('PageHeader', () => {
  it('renders one h1 with the title', async () => {
    const { container } = render(<PageHeader title="Placements" />)
    expect(screen.getAllByRole('heading')).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1, name: 'Placements' })).toHaveClass('text-app-h1', 'text-navy')
    await expectNoAxeViolations(container)
  })

  it('renders eyebrow, description, meta and actions', async () => {
    const { container } = render(
      <PageHeader
        title="Placements"
        eyebrow="Nx Ops"
        description="Who is working with whom."
        meta="Updated just now"
        actions={
          <>
            <Button>Record placement</Button>
            <Button variant="secondary">Export</Button>
          </>
        }
      />,
    )
    expect(screen.getByText('Nx Ops')).toHaveClass('label-app', 'text-accent')
    expect(screen.getByText('Who is working with whom.')).toHaveClass('text-ink-soft', 'max-w-[65ch]')
    expect(screen.getByText('Updated just now')).toHaveClass('text-app-caption', 'text-ink-soft')
    expect(screen.getByRole('button', { name: 'Record placement' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export' }).parentElement).toHaveClass('flex-wrap', 'gap-2')
    await expectNoAxeViolations(container)
  })

  it('omits optional parts that are not given', () => {
    const { container } = render(<PageHeader title="Placements" />)
    expect(container.querySelectorAll('p')).toHaveLength(0)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('page size is a stacked heading', () => {
    const { container } = render(<PageHeader title="Placements" />)
    expect(container.firstElementChild).toHaveClass('flex-col')
    expect(container.firstElementChild).not.toHaveClass('bg-surface')
  })

  it('bar size is the white bar, with a smaller h1 and meta pushed right', async () => {
    const { container } = render(<PageHeader size="bar" title="Placements" meta="Updated just now" />)
    expect(container.firstElementChild).toHaveClass(
      'bg-surface',
      'border-b',
      'border-line',
      'px-7',
      'py-[22px]',
      'flex-wrap',
      'gap-4',
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('text-app-h2', 'text-navy')
    expect(screen.getByText('Updated just now')).toHaveClass('ml-auto')
    await expectNoAxeViolations(container)
  })

  it('bar size pushes actions right when there is no meta', () => {
    render(<PageHeader size="bar" title="Placements" actions={<Button>Record</Button>} />)
    expect(screen.getByRole('button', { name: 'Record' }).parentElement).toHaveClass('ml-auto')
  })

  it('has square corners', () => {
    const { container } = render(<PageHeader title="Placements" eyebrow="Nx Ops" />)
    expect(container.innerHTML).not.toMatch(/round(ed)/)
  })

  it('renders nothing and reports an error when the title is missing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<PageHeader title=" " />)
    expect(container).toBeEmptyDOMElement()
    expect(error).toHaveBeenCalledWith(expect.stringContaining('PageHeader: title is required'))
  })
})
