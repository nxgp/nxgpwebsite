import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { Avatar } from './Avatar'

describe('Avatar', () => {
  it('is an image named after the person, with hidden initials', async () => {
    const { container } = render(<Avatar name="Maya R." />)
    const el = screen.getByRole('img', { name: 'Maya R.' })
    expect(el).toHaveTextContent('MR')
    expect(el.firstElementChild).toHaveAttribute('aria-hidden', 'true')
    expect(el).toHaveClass('bg-wash', 'text-accent', 'size-10', 'font-medium')
    await expectNoAxeViolations(container)
  })

  it('derives initials from the first and last word, at most two, uppercase', () => {
    render(
      <>
        <Avatar name="maya" />
        <Avatar name="maya quinn rivera" />
        <Avatar name="Dr. Jo Lee" />
      </>,
    )
    expect(screen.getByRole('img', { name: 'maya' })).toHaveTextContent('M')
    expect(screen.getByRole('img', { name: 'maya quinn rivera' })).toHaveTextContent('MR')
    expect(screen.getByRole('img', { name: 'Dr. Jo Lee' })).toHaveTextContent('DL')
  })

  it('ignores extra whitespace when deriving initials', () => {
    const { container } = render(<Avatar name="  maya   rivera " />)
    expect(container.firstElementChild).toHaveTextContent('MR')
  })

  it('uses the initials override', () => {
    render(<Avatar name="Tomas A." initials="t" />)
    expect(screen.getByRole('img', { name: 'Tomas A.' })).toHaveTextContent('T')
  })

  it.each([
    [32, 'size-8', 'text-app-caption'],
    [40, 'size-10', 'text-app-body'],
    [48, 'size-12', 'text-app-h3'],
  ] as const)('sizes %i', (size, box, text) => {
    render(<Avatar name="Maya R." size={size} />)
    expect(screen.getByRole('img')).toHaveClass(box, text)
  })

  it('renders the navy tone', async () => {
    const { container } = render(<Avatar name="Tomas A." tone="navy" />)
    expect(screen.getByRole('img')).toHaveClass('bg-navy', 'text-surface')
    await expectNoAxeViolations(container)
  })

  it('hides itself from assistive tech when decorative', async () => {
    const { container } = render(
      <p>
        <Avatar name="Maya R." decorative /> Maya R.
      </p>,
    )
    expect(screen.queryByRole('img')).toBeNull()
    const el = container.querySelector('span[aria-hidden="true"]')
    expect(el).not.toBeNull()
    expect(el).not.toHaveAttribute('aria-label')
    expect(el).not.toHaveAttribute('role')
    await expectNoAxeViolations(container)
  })

  it('merges className', () => {
    render(<Avatar name="Maya R." className="ml-2" />)
    expect(screen.getByRole('img')).toHaveClass('ml-2')
  })
})
