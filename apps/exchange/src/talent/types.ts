// The talent list's shapes and option lists (NXGP-40). Client-safe: nothing here imports
// server code, and the matching rules are imported for their types only.
import type { Money, Tier, WorkingHours } from '../lib/matching/rules'

export const TRACKS = [
  { id: 'full-stack', label: 'Full-stack product' },
  { id: 'agent', label: 'Agent engineering' },
  { id: 'retrieval', label: 'Retrieval and knowledge' },
  { id: 'data', label: 'Data engineering' },
  { id: 'platform', label: 'Platform and DevOps' },
  { id: 'qa', label: 'QA and test automation' },
  { id: 'mobile', label: 'Mobile' },
] as const
export type TrackId = (typeof TRACKS)[number]['id']

export const SKILLS = [
  { id: 'react', label: 'React' },
  { id: 'react-native', label: 'React Native' },
  { id: 'expo', label: 'Expo' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'nodejs', label: 'Node.js' },
  { id: 'nextjs', label: 'Next.js' },
  { id: 'python', label: 'Python' },
  { id: 'postgresql', label: 'PostgreSQL' },
  { id: 'swift', label: 'Swift' },
  { id: 'kotlin', label: 'Kotlin' },
  { id: 'llm-agents', label: 'LLM agents' },
  { id: 'rag', label: 'RAG' },
  { id: 'vector-search', label: 'Vector search' },
  { id: 'evals', label: 'Evals' },
  { id: 'data-pipelines', label: 'Data pipelines' },
  { id: 'aws', label: 'AWS' },
  { id: 'kubernetes', label: 'Kubernetes' },
  { id: 'ci-cd', label: 'CI/CD' },
  { id: 'playwright', label: 'Playwright' },
] as const
export type SkillId = (typeof SKILLS)[number]['id']

export const BADGES = [
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'mcp-author', label: 'MCP server author' },
  { id: 'langgraph', label: 'LangGraph' },
  { id: 'vercel-ai-sdk', label: 'Vercel AI SDK' },
  { id: 'temporal', label: 'Temporal' },
  { id: 'terraform', label: 'Terraform' },
  { id: 'dbt', label: 'dbt' },
] as const
export type BadgeId = (typeof BADGES)[number]['id']

/** The tiers that are listed. A test holds this to the matching rules' MATCHABLE_TIERS. */
export const LISTED_TIERS = [
  { id: 'certified', label: 'Certified' },
  { id: 'core', label: 'Nx Core' },
] as const satisfies ReadonlyArray<{ id: Tier; label: string }>
export type ListedTier = (typeof LISTED_TIERS)[number]['id']

export type TalentSkill = {
  id: SkillId
  /** What shows the skill. `null` means it is only mentioned, not verified. */
  evidence: string | null
}

export type TalentProfile = {
  id: string
  /** The profile's URL segment. Stored, never worked out from the name. */
  handle: string
  name: string
  headline: string
  tier: Tier
  published: boolean
  /** False while the listing is paused. */
  inMatching: boolean
  /** A city, for the card. */
  location: string
  track: TrackId
  skills: TalentSkill[]
  toolBadges: BadgeId[]
  credentials: string[]
  rate: Money
  availability: { hoursPerWeek: number; from: string }
  /** IANA name. */
  timeZone: string
  /** Working hours in `timeZone`, minutes after midnight. */
  localHours: WorkingHours
}

export type TalentMatch = {
  profile: TalentProfile
  /** Shared with a 09:00-17:00 day in the client's zone (`tz`) on the day of the search. */
  overlapMinutes: number
  /** What this profile matched, from the search and filters only. Empty when nothing is set. */
  matches: string[]
}

export type ProfileCredential = {
  id: string
  kind: 'assessment' | 'badge'
  /** Set for a tool badge. */
  badge?: BadgeId
  /** For an assessment, the same words as the skill's `evidence`. */
  title: string
  /** What was tested, short. */
  subtitle: string
  score: number
  passLine: number
  /** YYYY-MM-DD. */
  issuedAt: string
  /** YYYY-MM-DD. */
  expiresAt: string
  summary: { tested: string; checked: string }
}

export type ProfileWork = {
  title: string
  client: string
  result: string
  skills: string[]
}

export type TalentProfileDetail = {
  profile: TalentProfile
  credentials: ProfileCredential[]
  work: ProfileWork[]
  /** Listed by the developer, not checked by NXGP. */
  otherCredentials: string[]
}

/** The filtered, ranked list and one profile. Sample data today; Supabase later. */
export interface TalentSource {
  search(query: TalentQuery, now: Date): Promise<{ total: number; matches: TalentMatch[] }>
  /** `null` for an unknown handle and for anyone who is not listed. */
  profile(handle: string, now: Date): Promise<TalentProfileDetail | null>
}

export const AVAILABILITY = [
  { id: 'now', label: 'Now', days: 0 },
  { id: '2w', label: 'Within 2 weeks', days: 14 },
  { id: '4w', label: 'Within 4 weeks', days: 28 },
] as const
export type AvailabilityId = (typeof AVAILABILITY)[number]['id']

/** Common client time zones. The first is the default. */
export const TIME_ZONES = [
  { id: 'America/New_York', label: 'US Eastern' },
  { id: 'America/Chicago', label: 'US Central' },
  { id: 'America/Denver', label: 'US Mountain' },
  { id: 'America/Los_Angeles', label: 'US Pacific' },
  { id: 'Europe/London', label: 'UK' },
  { id: 'Europe/Berlin', label: 'Central Europe' },
  { id: 'Asia/Kolkata', label: 'India' },
  { id: 'Australia/Sydney', label: 'Sydney' },
] as const
export type TimeZoneId = (typeof TIME_ZONES)[number]['id']

export const OVERLAP_HOURS = [2, 4, 6] as const
export type OverlapHours = (typeof OVERLAP_HOURS)[number]

export type SortId = 'best' | 'soonest'

export type TalentQuery = {
  q: string
  tracks: TrackId[]
  skills: SkillId[]
  tiers: ListedTier[]
  badges: BadgeId[]
  available: AvailabilityId | null
  tz: TimeZoneId
  overlap: OverlapHours | null
  /** Whole US dollars per hour. */
  min: number | null
  max: number | null
  sort: SortId
}
