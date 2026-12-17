import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as tailwind from 'tailwindcss'
import { beforeAll, describe, expect, it } from 'vitest'
import { Button } from '../basic/Button/Button'
import { Chip } from '../basic/Chip/Chip'
import { Field } from '../basic/Field/Field'
import { SourceChip } from '../assistant/SourceChip/SourceChip'
import { AppSidebar } from '../shells/AppSidebar/AppSidebar'
import { PassportRow } from '../passport/PassportRow/PassportRow'
import { ScoutLauncher } from '../assistant/ScoutLauncher/ScoutLauncher'
import { expectNoAxeViolations } from './axe'

// Proves the focus colour on dark surfaces with the real theme CSS, not class names.
// theme.css is compiled by Tailwind (only the utilities these tests use), injected into the
// document, and jsdom resolves the inherited custom properties.
//
// Tailwind keeps CSS nesting in its output (`.focus-ring { &:focus-visible { ... } }`). jsdom
// 31 understands nesting, so the CSS is injected as it is, with no flattening. If a jsdom
// upgrade stopped doing so, the accent test below fails too (the outline colour would not
// resolve), so a nesting regression cannot pass quietly.

// The two ring colours, as computed colours. They are read from probe elements once the compiled
// CSS is injected, so no colour value is repeated here (the tokens test pins the values).
let PERI = ''
let ACCENT = ''

function tokenColour(token: string) {
  const probe = document.createElement('span')
  probe.style.color = `var(${token})`
  document.body.append(probe)
  const colour = getComputedStyle(probe).color
  probe.remove()
  return colour
}

const themePath = join(import.meta.dirname, '../../../tokens/theme.css')

type Compile = (css: string, opts?: object) => Promise<{ build(candidates: string[]): string }>
const compile = ((tailwind as { compile?: Compile }).compile ??
  (tailwind as unknown as { default: { compile: Compile } }).default.compile) as Compile

let css = ''

beforeAll(async () => {
  const theme = readFileSync(themePath, 'utf8')
  const compiler = await compile(`@tailwind utilities;\n${theme}`)
  css = compiler.build(['focus-ring', 'focus-ring-on-dark', 'bg-navy', 'bg-ops'])
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)
  PERI = tokenColour('--color-peri')
  ACCENT = tokenColour('--color-accent')
})

describe('compiled theme', () => {
  it('has the focus-ring-on-dark rule and the root values it points at', () => {
    expect(css).toMatch(/\.focus-ring-on-dark\s*{\s*--focus-ring-color:\s*var\(--focus-ring-color-on-dark\);\s*}/)
    expect(css).toMatch(/--focus-ring-color-on-dark:\s*var\(--color-peri\);/)
    expect(css).toMatch(/--focus-ring-color:\s*var\(--color-accent\);/)
  })

  it('resolves the peri and accent probes to different colours', () => {
    expect(PERI).toMatch(/^rgb\(/)
    expect(ACCENT).toMatch(/^rgb\(/)
    expect(PERI).not.toBe(ACCENT)
  })
})

/** Tab until `el` has focus, so it gets :focus-visible (keyboard focus). */
async function tabTo(el: HTMLElement) {
  const user = userEvent.setup()
  for (let i = 0; i < 20 && document.activeElement !== el; i++) await user.tab()
  expect(el).toHaveFocus()
}

const ringColour = (el: HTMLElement) => getComputedStyle(el).outlineColor

function Controls() {
  return (
    <>
      <Button>Primary</Button>
      <Button variant="secondary">Secondary</Button>
      <Button variant="text">Text</Button>
      <Chip variant="filter" label="Nairobi" onEdit={() => {}} onRemove={() => {}} />
      <Field label="Display name" />
      <SourceChip label="Maya: case studies" href="#source" />
      <PassportRow
        title="Stage management"
        score={72}
        passLine={60}
        evidence={{ href: '#evidence', label: 'Replay' }}
      />
    </>
  )
}

describe.each(['bg-navy', 'bg-ops'])('focus ring inside a %s container with focus-ring-on-dark', (surface) => {
  it('is peri on every focusable control, and passes axe (colour contrast is checked in Storybook, not jsdom)', async () => {
    const { container } = render(
      <div className={`${surface} focus-ring-on-dark`}>
        <Controls />
      </div>,
    )
    const focusables = [
      screen.getByRole('button', { name: 'Primary' }),
      screen.getByRole('button', { name: 'Secondary' }),
      screen.getByRole('button', { name: 'Text' }),
      screen.getByRole('button', { name: 'Edit filter: Nairobi' }),
      screen.getByRole('button', { name: 'Remove filter: Nairobi' }),
      screen.getByLabelText('Display name'),
      screen.getByRole('link', { name: 'Maya: case studies' }),
      screen.getByRole('link', { name: /Replay/ }),
    ]
    for (const el of focusables) {
      await tabTo(el)
      expect(ringColour(el), el.outerHTML.slice(0, 80)).toBe(PERI)
    }
    await expectNoAxeViolations(container)
  })
})

describe('outside a dark container', () => {
  it('keeps the accent ring on a control with no focus-ring-on-dark above it', async () => {
    const { container } = render(
      <div>
        <Button>Light</Button>
      </div>,
    )
    const button = screen.getByRole('button', { name: 'Light' })
    await tabTo(button)
    expect(ringColour(button)).toBe(ACCENT)
    await expectNoAxeViolations(container)
  })

  it('ScoutLauncher variant="dark" carries its own peri ring; the light variant stays accent', async () => {
    const { container } = render(
      <div>
        <ScoutLauncher variant="dark">Dark</ScoutLauncher>
        <ScoutLauncher variant="light">Light</ScoutLauncher>
      </div>,
    )
    const dark = screen.getByRole('button', { name: 'Dark' })
    const light = screen.getByRole('button', { name: 'Light' })
    await tabTo(dark)
    expect(ringColour(dark)).toBe(PERI)
    await tabTo(light)
    expect(ringColour(light)).toBe(ACCENT)
    await expectNoAxeViolations(container)
  })
})

describe.each(['navy', 'ops'] as const)('AppSidebar tone %s', (tone) => {
  it('draws the peri ring on its first nav link', async () => {
    render(
      <>
        <AppSidebar
          tone={tone}
          brand={<span>Brand</span>}
          navLabel="App"
          navItems={[
            { label: 'First', href: '#first', current: true },
            { label: 'Second', href: '#second' },
          ]}
        />
        <main id="content" tabIndex={-1}>
          <h1>Page</h1>
        </main>
      </>,
    )
    const nav = screen.getByRole('navigation', { name: 'App' })
    const first = within(nav).getAllByRole('link')[0]
    await tabTo(first)
    expect(ringColour(first)).toBe(PERI)
  })
})
