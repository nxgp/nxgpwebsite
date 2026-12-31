'use client'

import { PageHeader } from '@nxgp/ui/layout/PageHeader'
import { useEffect, useReducer, useSyncExternalStore } from 'react'
import type { Dispatch } from 'react'
import { BriefDone } from './BriefDone'
import { BriefForm } from './BriefForm'
import { BriefReview } from './BriefReview'
import { SUMMARY_ID } from './ErrorSummary'
import { PreviewNotice } from './PreviewNotice'
import { briefReducer, initialState, shouldWarn } from './state'
import type { BriefAction, BriefState } from './state'
import { fieldId } from './types'

const TOP_ID = 'brief-top'
const HEADING_ID = 'brief-heading'

const headers = {
  form: {
    eyebrow: 'New brief · Step 1 of 2',
    title: 'Who do you need?',
    description: 'Answer these questions, then check your answers on the next step.',
  },
  review: {
    eyebrow: 'New brief · Step 2 of 2',
    title: 'Check your brief',
    description: 'These are your answers. Edit anything that is wrong.',
  },
  done: { eyebrow: 'New brief', title: 'This was a preview. Nothing was sent.', description: undefined },
}

/** What one step shows. Separate from BriefFlow so each step can be rendered from a state. */
export function BriefView({
  state,
  hydrated,
  dispatch,
}: {
  state: BriefState
  hydrated: boolean
  dispatch: Dispatch<BriefAction>
}) {
  return (
    <div id={TOP_ID} className="flex w-full max-w-3xl min-w-0 flex-col gap-6">
      <PreviewNotice />
      {/* PageHeader takes no ref, so this wrapper is what focus moves to on a new step. */}
      <div id={HEADING_ID} tabIndex={-1} className="focus-ring min-w-0 wrap-anywhere">
        <PageHeader {...headers[state.step]} />
      </div>
      {state.step === 'form' && <BriefForm state={state} hydrated={hydrated} dispatch={dispatch} />}
      {state.step === 'review' && state.draft && <BriefReview draft={state.draft} dispatch={dispatch} />}
      {state.step === 'done' && <BriefDone dispatch={dispatch} />}
    </div>
  )
}

const subscribe = () => () => {}

/** The brief form preview. Answers live in React memory only. */
export function BriefFlow() {
  const [state, dispatch] = useReducer(briefReducer, initialState)
  // False on the server and during hydration, true once the page is interactive.
  const hydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  )

  const { focus } = state
  useEffect(() => {
    if (!focus) return
    const id = focus.to === 'heading' ? HEADING_ID : focus.to === 'summary' ? SUMMARY_ID : fieldId(focus.field)
    const target = document.getElementById(id)
    target?.focus({ preventScroll: true })
    // For a new step, scroll to the top of the flow so the preview notice stays in view.
    const scrollTo = focus.to === 'heading' ? document.getElementById(TOP_ID) : target
    scrollTo?.scrollIntoView({ block: focus.to === 'field' ? 'center' : 'start' })
  }, [focus])

  const warn = shouldWarn(state)
  useEffect(() => {
    if (!warn) return
    const onLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [warn])

  return <BriefView state={state} hydrated={hydrated} dispatch={dispatch} />
}
