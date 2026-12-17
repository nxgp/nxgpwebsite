import type { Meta, StoryObj } from '@storybook/react-vite'
import { AINote } from './AINote'

const meta: Meta<typeof AINote> = {
  title: 'Assistant/AINote',
  component: AINote,
  args: {
    label: 'Scout draft, checked by NXGP',
    children: 'Anything Scout wrote carries a label that says what it is drafted from and who checked it.',
  },
  decorators: [
    (Story) => (
      <div className="max-w-xl">
        <Story />
      </div>
    ),
  ],
}
export default meta

type Story = StoryObj<typeof AINote>

/** Wash fill, no border. */
export const Note: Story = { args: { variant: 'note' } }

/** Navy border, for panels that take input. */
export const Panel: Story = { args: { variant: 'panel' } }

export const WithFooter: Story = {
  args: {
    footer: 'Built from the project notes. A reviewer checked it before it was sent.',
  },
}

/** Board 08: the evidence summary beside a decision the reviewer makes. */
export const EvidenceSummaryPanel: Story = {
  args: {
    variant: 'panel',
    label: 'Evidence summary · Scout, for the reviewer · never a decision',
    children: 'The submission covers the three requested areas and links its tests. Two answers cite no source.',
  },
}

/** Board 08: notes Scout wrote from an interview. */
export const InterviewNotes: Story = {
  args: {
    variant: 'note',
    label: 'Scout summary of the recording',
    children: 'The candidate walked through one past project and explained the trade-offs they made.',
    footer: 'A reviewer read this against the recording.',
  },
}
