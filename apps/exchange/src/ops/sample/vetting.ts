// The vetting queue (spec §09, Nx Ops), described as config.
import { defineQueue } from '../queue'

export const vettingQueue = defineQueue({
  id: 'vetting',
  label: 'Vetting',
  noun: { one: 'application', many: 'applications' },
  paths: { list: '/shells/ops', records: '/shells/ops/vetting' },
  statuses: [
    { id: 'in-progress', label: 'In progress', tone: 'neutral', canDecide: false },
    { id: 'awaiting-decision', label: 'Awaiting decision', tone: 'warn', canDecide: true },
    { id: 'first-decision', label: 'First decision recorded', tone: 'info', canDecide: false },
  ],
  columns: [
    { show: 'record', header: 'Applicant' },
    { show: 'field', field: 'track', header: 'Track' },
    { show: 'status', header: 'Status' },
    { show: 'assignee', header: 'Assigned to' },
    { show: 'received', header: 'Received' },
  ],
  filters: [
    { by: 'status', label: 'Status' },
    { by: 'assignee', label: 'Assigned to' },
  ],
  summary: [
    { field: 'track', label: 'Track' },
    { field: 'location', label: 'Location' },
    { field: 'focus', label: 'Main skills' },
  ],
  decisions: [
    { id: 'certify', label: 'Certify', adverse: false, reasonRequired: true, toStatus: 'first-decision' },
    { id: 'more-evidence', label: 'Ask for more evidence', adverse: false, reasonRequired: true, toStatus: 'first-decision' },
    { id: 'decline', label: 'Decline', adverse: true, reasonRequired: true, toStatus: 'first-decision' },
  ],
  decisionNote:
    "This records one person's decision. It isn't final: a second reviewer has to agree, and that step isn't built yet. Nothing is sent to the applicant.",
})
