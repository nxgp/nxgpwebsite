// Sample data for the Nx Ops preview. Every person here, staff and applicant, is invented, and so
// is everything recorded about them.
import type { Evidence, QueueRecord, StaffMember } from '../types'

const me: StaffMember = { id: 'staff-1', name: 'Tamsin Quillfeather' }
const bertil: StaffMember = { id: 'staff-2', name: 'Bertil Oakenshaw' }
const nimue: StaffMember = { id: 'staff-3', name: 'Nimue Farrowgate' }
const caspian: StaffMember = { id: 'staff-4', name: 'Caspian Underwell' }

export const sampleMe = me
export const sampleStaff: ReadonlyArray<StaffMember> = [me, bertil, nimue, caspian]
const kinds = {
  id: { title: 'Identity check', result: 'Confirmed', source: 'Identity check record' },
  skills: { title: 'Skills screen', result: 'Completed', source: 'Skills screen record' },
  build: { title: 'Build challenge', result: 'Submitted', source: "Reviewer's notes" },
  live: { title: 'Live interview', result: 'Held', source: "Interviewer's notes" },
}

function evidence(record: string, kind: keyof typeof kinds, detail: string): Evidence {
  return { id: `${record}-${kind}`, ...kinds[kind], detail }
}

const identity = 'The name on the document matches the application.'

export const vettingRecords: ReadonlyArray<QueueRecord> = [
  {
    id: 'app-101',
    title: 'Ottoline Brackenmoor',
    subtitle: 'Backend application',
    status: 'awaiting-decision',
    assignee: me,
    receivedAt: '2026-12-04T09:12:00Z',
    fields: { track: 'Backend', location: 'Harrowmere', focus: 'TypeScript, PostgreSQL' },
    evidence: [
      evidence('app-101', 'id', identity),
      evidence('app-101', 'skills', 'Covered API design and database queries.'),
      evidence('app-101', 'build', 'A booking service with an API, a schema and a short README.'),
      evidence('app-101', 'live', 'Walked through the schema and explained how two bookings for one slot are handled.'),
    ],
    aiSummary:
      'The identity document matches the application. The skills screen covered API design and database queries. The build challenge was a booking service with an API, a schema and a README. In the live interview they walked through the schema and the handling of two bookings for one slot.',
    history: [
      { id: 'app-101-h1', at: '2026-12-07T10:00:00Z', by: bertil, action: { type: 'assigned', to: me, from: null } },
      { id: 'app-101-h2', at: '2026-12-18T15:30:00Z', by: me, action: { type: 'note', text: 'Interview notes are attached to the evidence.' } },
    ],
  },
  {
    id: 'app-102',
    title: 'Perrin Vexley',
    subtitle: 'Frontend application',
    status: 'awaiting-decision',
    assignee: null,
    receivedAt: '2026-12-07T14:40:00Z',
    fields: { track: 'Frontend', location: 'Quenby Cross', focus: 'React, CSS' },
    evidence: [
      evidence('app-102', 'id', identity),
      evidence('app-102', 'skills', 'Covered component structure and accessibility.'),
      evidence('app-102', 'build', 'A filterable list with keyboard support and unit tests.'),
      evidence('app-102', 'live', 'Added a sort control to the list while talking through the choices.'),
    ],
    aiSummary:
      'The identity document matches the application. The skills screen covered component structure and accessibility. The build challenge was a filterable list with keyboard support and unit tests. In the live interview they added a sort control and talked through the choices.',
    history: [],
  },
  {
    id: 'app-103',
    title: 'Isaura Thimblewick',
    subtitle: 'Data application',
    status: 'in-progress',
    assignee: nimue,
    receivedAt: '2026-12-10T08:05:00Z',
    fields: { track: 'Data', location: 'Lintel Bay', focus: 'Python, SQL' },
    evidence: [
      evidence('app-103', 'id', identity),
      evidence('app-103', 'skills', 'Covered joins, window functions and data cleaning.'),
    ],
    history: [
      { id: 'app-103-h1', at: '2026-12-11T09:20:00Z', by: me, action: { type: 'assigned', to: nimue, from: null } },
    ],
  },
  {
    id: 'app-104',
    title: 'Lazlo Merriweather-Quint',
    subtitle: 'Mobile application',
    status: 'awaiting-decision',
    assignee: bertil,
    receivedAt: '2026-12-11T16:22:00Z',
    fields: { track: 'Mobile', location: 'Osierfield', focus: 'Swift, Kotlin' },
    evidence: [
      evidence('app-104', 'id', identity),
      evidence('app-104', 'skills', 'Covered app lifecycle and offline storage.'),
      evidence('app-104', 'build', 'A note-taking screen that saves while offline and syncs later.'),
      evidence('app-104', 'live', 'Explained the sync queue and what happens when the same note changes twice.'),
    ],
    aiSummary:
      'The identity document matches the application. The skills screen covered app lifecycle and offline storage. The build challenge was a note-taking screen that saves offline and syncs later. In the live interview they explained the sync queue and what happens when a note changes twice.',
    history: [
      { id: 'app-104-h1', at: '2026-12-14T09:45:00Z', by: me, action: { type: 'assigned', to: bertil, from: null } },
      { id: 'app-104-h2', at: '2026-12-22T11:05:00Z', by: bertil, action: { type: 'note', text: 'Read the build challenge and the interview notes.' } },
    ],
  },
  {
    id: 'app-105',
    title: 'Sabeth Korrigan',
    subtitle: 'Backend application',
    status: 'in-progress',
    assignee: null,
    receivedAt: '2026-12-15T11:48:00Z',
    fields: { track: 'Backend', location: 'Fallowdene', focus: 'Go, Redis' },
    evidence: [
      evidence('app-105', 'id', identity),
      evidence('app-105', 'skills', 'Covered concurrency and caching.'),
    ],
    history: [],
  },
  {
    id: 'app-106',
    title: 'Fennick Aldergrave',
    subtitle: 'Frontend application',
    status: 'in-progress',
    assignee: me,
    receivedAt: '2026-12-17T13:15:00Z',
    fields: { track: 'Frontend', location: 'Harrowmere', focus: 'Vue, TypeScript' },
    evidence: [
      evidence('app-106', 'id', identity),
      evidence('app-106', 'skills', 'Covered state handling and form validation.'),
      evidence('app-106', 'build', 'A multi-step form with validation on each step.'),
    ],
    history: [
      { id: 'app-106-h1', at: '2026-12-18T09:00:00Z', by: me, action: { type: 'assigned', to: me, from: null } },
    ],
  },
  {
    id: 'app-107',
    title: 'Marisol Pennyhollow',
    subtitle: 'Data application',
    status: 'awaiting-decision',
    assignee: nimue,
    receivedAt: '2026-12-18T10:30:00Z',
    fields: { track: 'Data', location: 'Quenby Cross', focus: 'Python, Airflow' },
    evidence: [
      evidence('app-107', 'id', identity),
      evidence('app-107', 'skills', 'Covered pipeline scheduling and testing.'),
      evidence('app-107', 'build', 'A daily import job that can be run again without duplicating rows.'),
      evidence('app-107', 'live', 'Described how a failed run is found and restarted.'),
    ],
    aiSummary:
      'The identity document matches the application. The skills screen covered pipeline scheduling and testing. The build challenge was a daily import job that can be run again without duplicating rows. In the live interview they described how a failed run is found and restarted.',
    history: [
      { id: 'app-107-h1', at: '2026-12-21T09:10:00Z', by: caspian, action: { type: 'assigned', to: nimue, from: null } },
    ],
  },
  {
    id: 'app-108',
    title: 'Dorian Slatewhistle',
    subtitle: 'Mobile application',
    status: 'in-progress',
    assignee: null,
    receivedAt: '2026-12-28T14:05:00Z',
    fields: { track: 'Mobile', location: 'Lintel Bay', focus: 'Kotlin' },
    evidence: [
      evidence('app-108', 'id', identity),
      evidence('app-108', 'skills', 'Covered navigation and background work.'),
    ],
    history: [],
  },
]
