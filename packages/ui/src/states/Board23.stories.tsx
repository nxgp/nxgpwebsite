import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactNode } from 'react'
import { fn } from 'storybook/test'
import { Button } from '../basic/Button/Button'
import { ConfirmCard } from '../assistant/ConfirmCard/ConfirmCard'
import { ScoutAnswer } from '../assistant/ScoutAnswer/ScoutAnswer'
import { DraftingStatus } from './DraftingStatus/DraftingStatus'
import { EmptyState } from './EmptyState/EmptyState'
import { ErrorState } from './ErrorState/ErrorState'
import { Notice } from './Notice/Notice'
import { ScoutUnavailable } from './ScoutUnavailable/ScoutUnavailable'
import { ScoutWorking } from './ScoutWorking/ScoutWorking'
import { Skeleton } from './Skeleton/Skeleton'
import { StateBox } from './StateBox/StateBox'

const meta: Meta = { title: 'States/Board 23 overview', parameters: { layout: 'padded' } }
export default meta

type Story = StoryObj

const grid =
  'grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,400px),1fr))]'

function Section({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section aria-label={name} className="flex flex-col gap-3.5">
      <h2 className="m-0 text-app-h2 text-navy">{name}</h2>
      <div className={grid}>{children}</div>
    </section>
  )
}

function Card({ tag, children }: { tag: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <span className="label-app text-[10.5px] text-ink-soft">{tag}</span>
      {children}
    </div>
  )
}

/** Every card on board 23, rebuilt from the state components and the existing Scout components. */
export const Overview: Story = {
  render: () => (
    <div className="flex flex-col gap-9">
      <div className="flex flex-col gap-1.5">
        <span className="label-app text-accent">States</span>
        <h1 className="m-0 text-app-h1 text-navy">Empty, loading, error and Scout states</h1>
        <p className="m-0 max-w-[72ch] text-app-body text-ink-soft">
          Use these patterns on every screen. Each state says what happened and gives one next step.
          Never a blank area or a bare spinner.
        </p>
      </div>

      <Section name="Empty">
        <Card tag="Client home · first visit">
          <EmptyState
            title="Who do you need?"
            primaryAction={<Button onClick={fn()}>Post a brief</Button>}
            secondaryAction={
              <Button variant="secondary" onClick={fn()}>
                Browse talent
              </Button>
            }
          >
            Describe the role in a sentence. NXGP sends a shortlist of vetted developers.
          </EmptyState>
        </Card>
        <Card tag="Developer search · no results">
          <EmptyState
            title="No one matches all of that"
            primaryAction={<Button onClick={fn()}>Drop healthcare apps</Button>}
            secondaryAction={
              <Button variant="secondary" onClick={fn()}>
                Get a shortlist from NXGP
              </Button>
            }
          >
            Scout suggests dropping &quot;healthcare apps&quot; to widen the search. Or let NXGP find
            someone for you.
          </EmptyState>
        </Card>
        <Card tag="Opportunities · before anything arrives">
          <EmptyState
            title="Nothing here yet"
            secondaryAction={
              <Button variant="secondary" onClick={fn()}>
                Check your profile
              </Button>
            }
          >
            Your profile goes live once NXGP approves it. After that you&apos;ll see briefs you&apos;re
            put forward for, with a note on why.
          </EmptyState>
        </Card>
        <Card tag="Nx Ops queue · all clear">
          <EmptyState title="No profiles waiting for review">New submissions appear here.</EmptyState>
        </Card>
      </Section>

      <Section name="Loading">
        <Card tag="Any list or profile · skeleton">
          <Skeleton variant="profile" label="profile" />
        </Card>
        <Card tag="Scout working · show the steps">
          <ScoutWorking
            title="Scout is building your shortlist"
            onStop={fn()}
            steps={[
              { label: 'Read your brief and call notes', state: 'done' },
              { label: 'Filtered published Mobile developers', state: 'done' },
              { label: 'Checking availability and overlap', state: 'current' },
              { label: 'Write why each person fits', state: 'pending' },
            ]}
          />
        </Card>
        <Card tag="Brief form · drafting requirements">
          <DraftingStatus title="Turning your description into requirements" progress={60} />
        </Card>
      </Section>

      <Section name="Errors">
        <Card tag="Shortlist link · expired or revoked">
          <ErrorState
            tone="emphasis"
            title="This shortlist link expired on Dec 14"
            primaryAction={<Button onClick={fn()}>Ask for a new link</Button>}
          >
            The developers may have taken other work since. Ask NXGP for a fresh shortlist.
          </ErrorState>
        </Card>
        <Card tag="Profile · no longer available">
          <ErrorState
            title="This profile isn't available"
            primaryAction={<Button onClick={fn()}>See similar developers</Button>}
          >
            The developer may be paused or fully booked. Scout can suggest similar people.
          </ErrorState>
        </Card>
        <Card tag="Save failed · keep the work">
          <ErrorState
            tone="warn"
            live
            title="We couldn't save your profile"
            primaryAction={<Button onClick={fn()}>Try again</Button>}
          >
            Your changes are kept on this device. Check your connection and try again.
          </ErrorState>
        </Card>
        <Card tag="Identity check · not verified">
          <ErrorState
            title="We couldn't verify your ID"
            primaryAction={<Button onClick={fn()}>Try again</Button>}
            secondaryAction={
              <Button variant="secondary" onClick={fn()}>
                Contact vetting
              </Button>
            }
          >
            The photo was too blurry to read. You can try once more now; if it fails again, our team
            will look at it with you.
          </ErrorState>
        </Card>
      </Section>

      <Section name="Scout states">
        <Card tag="No source in the record">
          <StateBox>
            <ScoutAnswer
              sources={[]}
              actions={
                <Button variant="secondary" onClick={fn()}>
                  Add to intro questions
                </Button>
              }
            >
              Maya&apos;s record doesn&apos;t say whether she has connected an app to a dental
              practice-management system. Ask her on the intro call.
            </ScoutAnswer>
          </StateBox>
        </Card>
        <Card tag="Guardrail · won't do it">
          {/* Board 23 shows no sources line here. ScoutAnswer always says what it drew on, so
              this card reads "Sources: none found" on purpose (PR 3 decision). */}
          <StateBox>
            <ScoutAnswer
              sources={[]}
              actions={<Button onClick={fn()}>Book an intro</Button>}
            >
              I can&apos;t share Maya&apos;s email or phone before an intro. I can book the intro now,
              and you&apos;ll both get each other&apos;s details once you accept.
            </ScoutAnswer>
          </StateBox>
        </Card>
        <Card tag="Action cancelled">
          <StateBox>
            <ConfirmCard
              state="cancelled"
              heading="Confirm before Scout books"
              cancelledHeading="Not booked"
              detail="Intro with Maya R. · Tue Dec 1, 9:30 am."
              confirmLabel="Book it"
              alternativeLabel="Pick another time"
              onConfirm={fn()}
              onAlternative={fn()}
            />
          </StateBox>
        </Card>
        <Card tag="Scout unavailable">
          <ScoutUnavailable onRetry={fn()} />
        </Card>
      </Section>

      <Section name="Review and visibility">
        <Card tag="Developer · profile in review">
          <StateBox>
            <Notice tone="warn">
              In review. Clients see your last approved profile until NXGP approves these changes.
            </Notice>
          </StateBox>
        </Card>
        <Card tag="Client · shared without an account">
          <StateBox>
            <Notice
              tone="info"
              action={
                <Button variant="secondary" onClick={fn()}>
                  Sign in
                </Button>
              }
            >
              You&apos;re viewing a private link. Your answers go to NXGP. Sign in to keep this
              shortlist with your company&apos;s briefs.
            </Notice>
          </StateBox>
        </Card>
      </Section>
    </div>
  ),
}
