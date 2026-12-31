import 'server-only'
import type { BadgeId, SkillId, TalentProfile, TalentSkill, TrackId } from './types'

// Sample data: every person, rate and credential here is invented. The page says so.

export type SampleProfile = Omit<TalentProfile, 'availability'> & {
  /** Start date as days from today, so the list doesn't go stale. */
  availability: { hoursPerWeek: number; inDays: number }
}

const verified = (id: SkillId, evidence: string): TalentSkill => ({ id, evidence })
const mentioned = (id: SkillId): TalentSkill => ({ id, evidence: null })

function sample(
  id: string,
  handle: string,
  name: string,
  headline: string,
  tier: 'certified' | 'core',
  track: TrackId,
  dollars: number,
  inDays: number,
  hoursPerWeek: number,
  timeZone: string,
  location: string,
  [start, end]: [number, number],
  skills: TalentSkill[],
  toolBadges: BadgeId[],
  credentials: string[],
): SampleProfile {
  return {
    id,
    handle,
    name,
    headline,
    tier,
    published: true,
    inMatching: true,
    track,
    skills,
    toolBadges,
    credentials,
    rate: { cents: dollars * 100, currency: 'USD' },
    availability: { hoursPerWeek, inDays },
    timeZone,
    location,
    localHours: { start: start * 60, end: end * 60 },
  }
}

export const SAMPLE_PROFILES: readonly SampleProfile[] = [
  sample(
    'sample-01', 'ilse-varnholt', 'Ilse Varnholt', 'Mobile developer for healthcare apps in React Native and Expo',
    'certified', 'mobile', 93, 0, 30, 'America/Chicago', 'Madison', [9, 17],
    [
      verified('react-native', 'Mobile practical task'),
      verified('expo', 'Mobile practical task'),
      verified('typescript', 'Code review sample'),
      mentioned('nodejs'),
    ],
    ['claude-code', 'cursor'],
    ['Patient scheduling app released on both app stores', 'Mobile accessibility audit'],
  ),
  sample(
    'sample-02', 'teodor-quillan', 'Teodor Quillan', 'Native and cross-platform apps for field teams',
    'core', 'mobile', 108, 12, 40, 'Europe/London', 'Leeds', [10, 18],
    [
      verified('swift', 'Mobile practical task'),
      verified('kotlin', 'Mobile practical task'),
      mentioned('react-native'),
      mentioned('typescript'),
    ],
    ['cursor'],
    ['Offline-first inspection app', 'Push notification redesign'],
  ),
  sample(
    'sample-03', 'nadia-ferrowind', 'Nadia Ferrowind', 'Full-stack product developer for booking and billing tools',
    'certified', 'full-stack', 79, 6, 35, 'America/Sao_Paulo', 'Curitiba', [9, 17],
    [
      verified('react', 'Full-stack practical task'),
      verified('nextjs', 'Full-stack practical task'),
      verified('postgresql', 'Code review sample'),
      mentioned('expo'),
      mentioned('python'),
    ],
    ['vercel-ai-sdk', 'claude-code'],
    ['Self-serve billing portal', 'Design system rollout'],
  ),
  sample(
    'sample-04', 'kofi-abernale', 'Kofi Abernale', 'Product developer who turns prototypes into dependable services',
    'core', 'full-stack', 121, 0, 20, 'Africa/Accra', 'Kumasi', [12, 20],
    [
      verified('typescript', 'Full-stack practical task'),
      verified('nodejs', 'Code review sample'),
      verified('react', 'Full-stack practical task'),
      mentioned('aws'),
    ],
    ['claude-code', 'temporal'],
    ['Payments reconciliation service', 'Led a move from a monolith to services'],
  ),
  sample(
    'sample-05', 'priyanka-solberg', 'Priyanka Solberg', 'Agent developer building tool-calling assistants with evals',
    'core', 'agent', 134, 20, 25, 'Asia/Kolkata', 'Pune', [13, 21],
    [
      verified('llm-agents', 'Agent practical task'),
      verified('evals', 'Evaluation harness review'),
      verified('python', 'Code review sample'),
      mentioned('typescript'),
    ],
    ['mcp-author', 'langgraph', 'claude-code'],
    ['Support triage assistant with human sign-off', 'Internal tool server for an operations team'],
  ),
  sample(
    'sample-06', 'bram-ostrowe', 'Bram Ostrowe', 'Agent workflows that hand off cleanly to people',
    'certified', 'agent', 97, 3, 40, 'Europe/Berlin', 'Leipzig', [12, 20],
    [
      verified('typescript', 'Agent practical task'),
      mentioned('llm-agents'),
      mentioned('evals'),
      mentioned('postgresql'),
    ],
    ['vercel-ai-sdk', 'temporal'],
    ['Document intake workflow for an insurer'],
  ),
  sample(
    'sample-07', 'yusra-halloway', 'Yusra Halloway', 'Search and retrieval over messy company knowledge',
    'core', 'retrieval', 118, 0, 30, 'America/New_York', 'Pittsburgh', [8, 16],
    [
      verified('rag', 'Retrieval practical task'),
      verified('vector-search', 'Retrieval practical task'),
      verified('python', 'Code review sample'),
      mentioned('postgresql'),
    ],
    ['langgraph'],
    ['Policy search assistant with cited answers', 'Healthcare records indexing project'],
  ),
  sample(
    'sample-08', 'mateo-ruhlander', 'Mateo Ruhlander', 'Knowledge bases and answer quality measurement',
    'certified', 'retrieval', 86, 24, 20, 'America/Los_Angeles', 'Sacramento', [9, 17],
    [
      verified('evals', 'Retrieval practical task'),
      verified('vector-search', 'Code review sample'),
      mentioned('rag'),
      mentioned('python'),
    ],
    ['claude-code'],
    ['Relevance test suite for a help center'],
  ),
  sample(
    'sample-09', 'anouk-zielinski', 'Anouk Zielinski', 'Data pipelines and warehouse modeling',
    'certified', 'data', 91, 45, 40, 'Europe/Warsaw', 'Gdansk', [9, 17],
    [
      verified('data-pipelines', 'Data practical task'),
      verified('postgresql', 'Data practical task'),
      mentioned('python'),
      mentioned('aws'),
    ],
    ['dbt', 'temporal'],
    ['Warehouse migration with no reporting downtime'],
  ),
  sample(
    'sample-10', 'dmitri-castellane', 'Dmitri Castellane', 'Platform work: clusters, delivery pipelines and on-call hygiene',
    'core', 'platform', 126, 9, 30, 'Australia/Adelaide', 'Adelaide', [8, 16],
    [
      verified('kubernetes', 'Platform practical task'),
      verified('ci-cd', 'Platform practical task'),
      verified('aws', 'Infrastructure review'),
      mentioned('python'),
    ],
    ['terraform'],
    ['Certified Kubernetes Administrator', 'Zero-downtime release pipeline'],
  ),
  sample(
    'sample-11', 'renske-oduya', 'Renske Oduya', 'DevOps for small teams that ship often',
    'certified', 'platform', 74, 0, 15, 'America/Toronto', 'Ottawa', [13, 21],
    [
      verified('ci-cd', 'Platform practical task'),
      mentioned('kubernetes'),
      mentioned('aws'),
      mentioned('nodejs'),
    ],
    ['terraform', 'claude-code'],
    ['AWS Certified Developer'],
  ),
  sample(
    'sample-12', 'lucan-meridew', 'Lucan Meridew', 'Test automation for web and mobile releases',
    'certified', 'qa', 68, 16, 35, 'Asia/Manila', 'Pasig', [17, 1],
    [
      verified('playwright', 'QA practical task'),
      verified('ci-cd', 'Code review sample'),
      mentioned('react-native'),
      mentioned('typescript'),
    ],
    ['cursor'],
    ['Release checks for a clinic booking app'],
  ),
]
