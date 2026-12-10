import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Button } from '../../basic/Button/Button'
import { EmptyState } from './EmptyState'

const meta: Meta<typeof EmptyState> = {
  title: 'States/EmptyState',
  component: EmptyState,
  args: { title: 'Nothing here yet', children: 'One sentence that says why and what happens next.' },
  decorators: [
    (Story) => (
      <div className="max-w-md">
        <Story />
      </div>
    ),
  ],
}
export default meta

type Story = StoryObj<typeof EmptyState>

/** Board 23: client home, first visit. */
export const ClientFirstVisit: Story = {
  args: {
    title: 'Who do you need?',
    children: 'Describe the role in a sentence. NXGP sends a shortlist of vetted developers.',
    primaryAction: <Button onClick={fn()}>Post a brief</Button>,
    secondaryAction: (
      <Button variant="secondary" onClick={fn()}>
        Browse talent
      </Button>
    ),
  },
}

/** Board 23: developer search with no results. */
export const SearchNoResults: Story = {
  args: {
    title: 'No one matches all of that',
    children:
      'Scout suggests dropping "healthcare apps" to widen the search. Or let NXGP find someone for you.',
    primaryAction: <Button onClick={fn()}>Drop healthcare apps</Button>,
    secondaryAction: (
      <Button variant="secondary" onClick={fn()}>
        Get a shortlist from NXGP
      </Button>
    ),
  },
}

/** Board 23: opportunities, before anything arrives. Only a secondary action. */
export const OpportunitiesEmpty: Story = {
  args: {
    title: 'Nothing here yet',
    children:
      "Your profile goes live once NXGP approves it. After that you'll see briefs you're put forward for, with a note on why.",
    secondaryAction: (
      <Button variant="secondary" onClick={fn()}>
        Check your profile
      </Button>
    ),
  },
}

/** Board 23: Nx Ops queue, all clear. No action: there is nothing for the person to do. */
export const OpsQueueAllClear: Story = {
  args: {
    title: 'No profiles waiting for review',
    children: 'New submissions appear here.',
  },
}

/** The title is an `h2` here; the default is `h3`. */
export const HeadingLevel2: Story = { args: { headingLevel: 2 } }
