import type { Decorator, Meta, StoryObj } from '@storybook/react-vite'
import type { ReactNode } from 'react'
import { StatusPill } from '../../basic/StatusPill'
import { Tracker, TrackerStep } from './TrackerStep'

const meta: Meta<typeof TrackerStep> = {
  title: 'Passport/TrackerStep',
  component: TrackerStep,
  decorators: [
    (Story) => (
      <div className="max-w-2xl">
        <Story />
      </div>
    ),
  ],
}
export default meta

// A step is a list item, so the single-step stories put it in a Tracker.
const inTracker: Decorator = (Story) => (
  <Tracker>
    <Story />
  </Tracker>
)

type Story = StoryObj<typeof TrackerStep>

export const Done: Story = {
  decorators: [inTracker],
  args: { state: 'done', number: 1, title: 'Skills screen', subtitle: 'Passed' },
}
export const Current: Story = {
  decorators: [inTracker],
  args: {
    state: 'current',
    number: 4,
    title: 'Build challenge',
    subtitle: 'Submitted Nov 27',
    status: <StatusPill status="info">In review</StatusPill>,
  },
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="bg-surface px-3.5 py-3">
      <div className="text-app-caption text-ink-faint">{label}</div>
      <div className="text-[13px] text-navy">{children}</div>
    </div>
  )
}

const details = (
  <div
    className="grid gap-2.5"
    style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))' }}
  >
    <Detail label="Task">Add offline sync to a small mobile app, with tests</Detail>
    <Detail label="Hidden tests">Run after you submit</Detail>
    <Detail label="Reviewers look at">Sync conflicts, tests, your design note</Detail>
  </div>
)

/** Expanded content sits under the row, indented to line up with the title. */
export const CurrentWithDetails: Story = {
  decorators: [inTracker],
  args: {
    ...Current.args,
    state: 'current',
    number: 4,
    title: 'Build challenge',
    children: details,
  },
}
export const Upcoming: Story = {
  decorators: [inTracker],
  args: { state: 'upcoming', number: 5, title: 'Live defense', subtitle: 'Walk through your own submission' },
}

/** Modelled on the onboarding screen: three done, one current with details, two upcoming. */
export const FullTracker: Story = {
  render: () => (
    <Tracker aria-label="Onboarding steps">
      <TrackerStep state="done" number={1} title="Account created" subtitle="Email confirmed" />
      <TrackerStep state="done" number={2} title="Skills screen" subtitle="Passed" />
      <TrackerStep state="done" number={3} title="Technical screen" subtitle="Passed" />
      <TrackerStep
        state="current"
        number={4}
        title="Build challenge"
        subtitle="Submitted Nov 27"
        status={<StatusPill status="info">In review</StatusPill>}
      >
        {details}
      </TrackerStep>
      <TrackerStep
        state="upcoming"
        number={5}
        title="Live defense"
        subtitle="Walk through your own submission with an NXGP engineer."
      />
      <TrackerStep
        state="upcoming"
        number={6}
        title="Certified · build your profile"
        subtitle="Example detail for the last step."
      />
    </Tracker>
  ),
}
