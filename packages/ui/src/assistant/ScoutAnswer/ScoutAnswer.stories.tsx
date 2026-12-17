import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Button } from '../../basic/Button/Button'
import { ScoutAnswer } from './ScoutAnswer'

const meta: Meta<typeof ScoutAnswer> = {
  title: 'Assistant/ScoutAnswer',
  component: ScoutAnswer,
  args: { children: 'Answer text', sources: [] },
  decorators: [
    (Story) => (
      <div className="max-w-xl">
        <Story />
      </div>
    ),
  ],
}
export default meta

type Story = StoryObj<typeof ScoutAnswer>

/** Board 22: an answer with source chips. */
export const WithSources: Story = {
  args: {
    children:
      'Maya has built two apps that handle patient data. Tomás has none on record but has shipped more apps.',
    sources: [
      { label: 'Maya: case studies', href: '#maya-case-studies' },
      { label: 'Tomás: track record', href: '#tomas-track-record' },
    ],
  },
}

/** Board 23: no source in the record. Says so, and offers a next step. */
export const NoSourceInRecord: Story = {
  args: {
    children:
      "Maya's record doesn't say whether she has connected an app to a dental practice-management system. Ask her on the intro call.",
    sources: [],
    actions: (
      <Button size="sm" variant="secondary" onClick={fn()}>
        Add to intro questions
      </Button>
    ),
  },
}

/**
 * Board 23: Scout won't do it and offers the allowed alternative. The board shows no
 * sources row here. This story passes none, so it says "Sources: none found": that is the
 * honest line when the reason is a rule, not a record, and it keeps the "every answer
 * cites or says it has none" rule without an exception.
 */
export const Guardrail: Story = {
  args: {
    children:
      "I can't share Maya's email or phone before an intro. I can book the intro now, and you'll both get each other's details once you accept.",
    sources: [],
    actions: (
      <Button size="sm" onClick={fn()}>
        Book an intro
      </Button>
    ),
  },
}
