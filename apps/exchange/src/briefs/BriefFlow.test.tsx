import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { count } from '../shells/testing'
import { BriefFlow, BriefView } from './BriefFlow'
import { briefReducer, initialState } from './state'
import type { BriefAction, BriefState } from './state'
import type { FieldName } from './types'
import { FIELD_ORDER, fieldId } from './types'

const today = '2030-03-10'
const run = (state: BriefState, ...actions: BriefAction[]) => actions.reduce(briefReducer, state)
const change = (field: FieldName, value: string): BriefAction => ({ type: 'change', field, value, today })

const render = (state: BriefState, hydrated = true) =>
  renderToStaticMarkup(<BriefView state={state} hydrated={hydrated} dispatch={() => {}} />)

/** The opening tag of the element with this id. */
const tag = (html: string, id: string) => html.match(new RegExp(`<[a-z]+\\b[^>]*\\sid="${id}"[^>]*>`))?.[0] ?? ''

const form = initialState
const failed = run(initialState, { type: 'submit', today })
const review = run(
  initialState,
  change('description', 'First line\nSecond line'),
  change('mustHave', 'React Native, C++'),
  change('startDate', '2030-04-01'),
  change('hours', '25'),
  change('mode', 'managed'),
  { type: 'submit', today },
)
const done = run(review, { type: 'finish' })

describe.each([
  ['form', form, 'Who do you need?'],
  ['failed form', failed, 'Who do you need?'],
  ['review', review, 'Check your brief'],
  ['done', done, 'This was a preview. Nothing was sent.'],
])('the %s step', (_, state, title) => {
  const html = render(state)

  it('has one h1 and the preview notice above it', () => {
    expect(count(html, '<h1')).toBe(1)
    expect(html).toMatch(new RegExp(`<h1[^>]*>${title.replace('?', '\\?')}</h1>`))
    expect(html.indexOf('>Preview. ')).toBeGreaterThan(-1)
    expect(html.indexOf('>Preview. ')).toBeLessThan(html.indexOf('<h1'))
  })
})

describe('the form', () => {
  const html = render(form)

  it('labels every text control, with no name attribute', () => {
    for (const field of FIELD_ORDER.filter((f) => f !== 'mode')) {
      expect(tag(html, fieldId(field)), field).not.toBe('')
      expect(tag(html, fieldId(field))).not.toContain(' name=')
      expect(tag(html, fieldId(field))).toContain('autoComplete="off"')
      expect(html).toContain(`<label for="${fieldId(field)}"`)
    }
    expect(tag(html, fieldId('startDate'))).toContain('type="date"')
    expect(tag(html, fieldId('hours'))).toContain('inputMode="numeric"')
  })

  it('offers three ways to go ahead with none picked', () => {
    expect(count(html, 'type="radio"')).toBe(3)
    expect(html).not.toContain('checked=""')
    expect(html).toContain('Have NXGP run it')
  })

  it('disables every control until the page is interactive, and none after', () => {
    for (const before of [renderToStaticMarkup(<BriefFlow />), render(form, false)]) {
      const fieldset = before.match(/<fieldset role="radiogroup"[^>]*>/)?.[0] ?? ''
      expect(fieldset).toContain('disabled=""')
      // The radios are disabled by their fieldset; every other control says so itself.
      const controls = (before.match(/<(input|textarea|select|button)\b[^>]*>/g) ?? []).filter(
        (control) => !control.includes('type="radio"'),
      )
      expect(controls).toHaveLength(FIELD_ORDER.length)
      for (const control of controls) expect(control).toContain('disabled=""')
    }
    expect(html).not.toContain('disabled=""')
  })

  it('caps the date year at four digits', () => {
    expect(tag(html, fieldId('startDate'))).toContain('max="9999-12-31"')
  })

  it('shows no errors before a submit', () => {
    expect(html).not.toContain('aria-invalid')
    expect(html).not.toContain('brief-errors')
  })
})

describe('a failed submit', () => {
  const html = render(failed)

  it('lists each problem as a link to its field, in field order', () => {
    const links = [...html.matchAll(/<a href="#(brief-[A-Za-z]+)"/g)].map((match) => match[1])
    expect(links).toEqual(['description', 'mustHave', 'startDate', 'hours', 'mode'].map((f) => fieldId(f as FieldName)))
    expect(html).toContain('There are 5 problems')
    expect(tag(html, 'brief-errors')).toContain('tabindex="-1"')
  })

  it('ties each error to its control', () => {
    for (const field of ['description', 'mustHave', 'startDate', 'hours'] as const) {
      const control = tag(html, fieldId(field))
      expect(control).toContain('aria-invalid="true"')
      expect(control).toContain(`aria-describedby="${fieldId(field)}-error"`)
      expect(tag(html, `${fieldId(field)}-error`)).not.toBe('')
    }
    expect(tag(html, fieldId('niceToHave'))).not.toContain('aria-invalid')
    const group = html.match(/<fieldset role="radiogroup"[^>]*>/)?.[0] ?? ''
    expect(group).toContain('aria-invalid="true"')
    expect(group).toContain('aria-describedby="brief-mode-error"')
    expect(tag(html, 'brief-mode-error')).not.toBe('')
  })
})

describe('the review', () => {
  const html = render(review)

  it('shows the answers, with line breaks kept and blanks marked', () => {
    expect(html).toContain('First line\nSecond line')
    expect(html).toContain('whitespace-pre-wrap')
    for (const text of ['React Native', 'C++', 'April 1, 2030', 'Have NXGP run it']) expect(html).toContain(text)
    // Nice to have, budget and compliance were left blank.
    expect(count(html, '>Not given<')).toBe(3)
  })

  it('gives every answer its own Edit button', () => {
    const names = [...html.matchAll(/aria-label="(Edit [^"]+)"/g)].map((match) => match[1])
    expect(names).toHaveLength(8)
    expect(new Set(names).size).toBe(8)
    expect(names).toContain('Edit start date')
    expect(html).toContain('>Finish preview</button>')
    expect(html).toContain('>Back to the form</button>')
  })
})

describe('the done step', () => {
  it('says nothing was saved or sent, with a way back and a fresh start', () => {
    const html = render(done)
    expect(html).toContain('not saved or sent')
    expect(html).toContain('>Go back to your brief</button>')
    expect(html).toContain('>Start a new brief</button>')
  })
})
