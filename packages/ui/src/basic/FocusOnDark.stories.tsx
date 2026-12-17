import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactNode } from 'react'
import { expect, userEvent } from 'storybook/test'
import { ScoutLauncher } from '../assistant/ScoutLauncher/ScoutLauncher'
import { SourceChip as SourceChipControl } from '../assistant/SourceChip/SourceChip'
import { PassportRow } from '../passport/PassportRow/PassportRow'
import { Button } from './Button/Button'
import { Chip } from './Chip/Chip'
import { Field as FieldControl } from './Field/Field'

const meta: Meta = {
  title: 'Accessibility/Focus on dark surfaces',
  parameters: {
    docs: {
      description: {
        component:
          'The accent focus ring is about 2.1:1 on navy and 2.3:1 on black, under the 3:1 a focus indicator needs. ' +
          'Put `focus-ring-on-dark` on the dark container and every focus ring inside turns peri. ' +
          'Each story tabs to every control and checks the computed outline colour in the browser. ' +
          'These stories test the focus ring only. Button\'s text variant, Field\'s label and PassportRow ' +
          'have no dark tone yet, so the stories override their colours (`text-peri` on the text button, a ' +
          '`text-mist` label, a white card behind PassportRow). Those components are not supported on dark ' +
          'surfaces without such overrides.',
      },
    },
  },
}
export default meta

type Story = StoryObj

/** The computed colour the browser reports for a token, read from a probe element. */
function tokenColour(host: HTMLElement, token: string) {
  const probe = document.createElement('span')
  probe.style.color = `var(${token})`
  host.append(probe)
  const colour = getComputedStyle(probe).color
  probe.remove()
  return colour
}

/**
 * Tabs through every focusable control in the story and checks its focus ring is peri.
 * Keyboard focus, so the :focus-visible rule applies.
 */
async function expectPeriRings(canvasElement: HTMLElement, count: number) {
  const peri = tokenColour(canvasElement, '--color-peri')
  const controls = canvasElement.querySelectorAll<HTMLElement>('a[href], button, input, textarea')
  await expect(controls).toHaveLength(count)
  for (const control of controls) {
    await userEvent.tab()
    await expect(control).toHaveFocus()
    await expect(getComputedStyle(control).outlineColor).toBe(peri)
  }
}

/**
 * The navy sidebar and the black Ops sidebar, side by side. `inherit` puts `focus-ring-on-dark`
 * on each panel, as the shells do; the Scout launcher story leaves it off to show that the
 * dark launcher does not need it.
 */
function Panels({ children, inherit = true }: { children: ReactNode; inherit?: boolean }) {
  const panel = `flex w-72 flex-col items-start gap-sp-12 p-sp-16 ${inherit ? 'focus-ring-on-dark' : ''}`
  return (
    <div className="flex flex-wrap gap-sp-16">
      <div className={`bg-navy ${panel}`}>{children}</div>
      <div className={`bg-ops ${panel}`}>{children}</div>
    </div>
  )
}

export const ButtonPrimary: Story = {
  render: () => (
    <Panels>
      <Button>Primary</Button>
    </Panels>
  ),
  play: ({ canvasElement }) => expectPeriRings(canvasElement, 2),
}

export const ButtonSecondary: Story = {
  render: () => (
    <Panels>
      <Button variant="secondary">Secondary</Button>
    </Panels>
  ),
  play: ({ canvasElement }) => expectPeriRings(canvasElement, 2),
}

/**
 * The text button has no dark tone: it is accent on light surfaces, which fails contrast on dark
 * ones. This story overrides it to peri text with the important modifier (the component has no conflict merging, so a
 * plain `text-peri` would lose to its own `text-accent`).
 */
export const ButtonText: Story = {
  render: () => (
    <Panels>
      <Button variant="text" className="text-peri! hover:text-surface!">
        Text
      </Button>
    </Panels>
  ),
  play: ({ canvasElement }) => expectPeriRings(canvasElement, 2),
}

/** A filter chip has two buttons: the label (edit) and the remove button. */
export const ChipFilter: Story = {
  render: () => (
    <Panels>
      <Chip variant="filter" label="Nairobi" onEdit={() => {}} onRemove={() => {}} />
    </Panels>
  ),
  play: ({ canvasElement }) => expectPeriRings(canvasElement, 4),
}

/**
 * The input is white by design (`bg-surface`), so only the label sits on the dark panel. Field's
 * label has no dark tone: its own grey fails contrast on navy and Field has no conflict merging,
 * so this story passes the label as a span with the `text-mist` token. `label` accepts any node.
 */
export const Field: Story = {
  render: () => (
    <Panels>
      <FieldControl className="w-full" label={<span className="text-mist">Display name</span>} />
    </Panels>
  ),
  play: ({ canvasElement }) => expectPeriRings(canvasElement, 2),
}

export const SourceChip: Story = {
  render: () => (
    <Panels>
      <SourceChipControl label="Maya: case studies" href="#source" />
    </Panels>
  ),
  play: ({ canvasElement }) => expectPeriRings(canvasElement, 2),
}

/**
 * PassportRow has no dark tone. It is a card of its own, so this story keeps a white fill behind
 * it on the dark panel; its title and evidence link use the colours designed for a light surface.
 */
export const PassportRowEvidence: Story = {
  render: () => (
    <Panels>
      <PassportRow
        className="w-full bg-surface"
        title="Stage management"
        subtitle="Verified by replay"
        score={72}
        passLine={60}
        evidence={{ href: '#evidence', label: 'Replay' }}
      />
    </Panels>
  ),
  play: ({ canvasElement }) => expectPeriRings(canvasElement, 2),
}

/** No `focus-ring-on-dark` on the panels: the dark launcher carries its own. */
export const ScoutLauncherDark: Story = {
  render: () => (
    <Panels inherit={false}>
      <ScoutLauncher variant="dark">Ask Scout</ScoutLauncher>
    </Panels>
  ),
  play: ({ canvasElement }) => expectPeriRings(canvasElement, 2),
}
