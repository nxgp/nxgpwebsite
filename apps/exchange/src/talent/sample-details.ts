import 'server-only'
import type { BadgeId, ProfileCredential, ProfileWork } from './types'

// Sample data behind each profile: every score, date, client and result here is invented.

export type SampleCredential = Omit<ProfileCredential, 'issuedAt' | 'expiresAt'> & {
  /** Days before today, so a sample credential doesn't quietly expire. */
  issuedDaysAgo: number
}

export type SampleDetail = {
  credentials: SampleCredential[]
  work: ProfileWork[]
  otherCredentials: string[]
}

const PASS_LINE = 70

type Test = { subtitle: string; tested: string; checked: string }

/** One entry per evidence label used in the sample skills. */
const ASSESSMENTS: Record<string, Test> = {
  'Mobile practical task': {
    subtitle: 'Building a feature in a mobile app',
    tested: 'Adding a feature with offline handling to a small mobile app.',
    checked: 'Scored against a rubric covering behavior on device, error handling and code structure.',
  },
  'Full-stack practical task': {
    subtitle: 'A feature from screen to database',
    tested: 'Building a form, its server logic and its storage in a small web app.',
    checked: 'Scored against a rubric covering correct behavior, validation and tests.',
  },
  'Agent practical task': {
    subtitle: 'A tool-calling assistant',
    tested: 'Building an assistant that calls tools and asks a person before it acts.',
    checked: 'Scored against a rubric covering tool use, failure handling and the approval step.',
  },
  'Retrieval practical task': {
    subtitle: 'Search over a document set',
    tested: 'Indexing a set of documents and answering questions with citations.',
    checked: 'Scored on a fixed question set for relevance and correct citations.',
  },
  'Data practical task': {
    subtitle: 'A pipeline and its data model',
    tested: 'Loading messy source files into a modeled set of tables.',
    checked: 'Scored against a rubric covering correctness, reruns and data checks.',
  },
  'Platform practical task': {
    subtitle: 'Deploying and operating a service',
    tested: 'Deploying a small service with a pipeline, health checks and a rollback.',
    checked: 'Scored against a rubric covering the deploy, the rollback and the configuration.',
  },
  'QA practical task': {
    subtitle: 'Automated tests for a web app',
    tested: 'Writing browser tests for the main paths of a small app with seeded faults.',
    checked: 'Scored on the faults caught and on whether the tests run the same way twice.',
  },
  'Code review sample': {
    subtitle: 'Reading and improving a change',
    tested: 'Commenting on a prepared code change that has planted problems.',
    checked: 'Scored against the list of planted problems and the quality of the comments.',
  },
  'Evaluation harness review': {
    subtitle: 'Measuring answer quality',
    tested: 'Improving a small evaluation harness for a model-backed feature.',
    checked: 'Scored against a rubric covering the test cases, the measures and repeatability.',
  },
  'Infrastructure review': {
    subtitle: 'A cloud setup and its risks',
    tested: 'Finding problems in a prepared cloud configuration and proposing fixes.',
    checked: 'Scored against the list of planted problems and the proposed fixes.',
  },
}

const BADGE_TESTS: Record<BadgeId, Test & { label: string }> = {
  'claude-code': {
    label: 'Claude Code',
    subtitle: 'Agent-assisted development',
    tested: 'Completing a change in an unfamiliar codebase with Claude Code.',
    checked: 'Scored on the finished change, its tests and how the output was checked.',
  },
  cursor: {
    label: 'Cursor',
    subtitle: 'Editor-assisted development',
    tested: 'Completing a change in an unfamiliar codebase with Cursor.',
    checked: 'Scored on the finished change, its tests and how the output was checked.',
  },
  'mcp-author': {
    label: 'MCP server author',
    subtitle: 'Writing a tool server',
    tested: 'Writing a small MCP server with two tools and input checks.',
    checked: 'Scored by calling the tools with good and bad input.',
  },
  langgraph: {
    label: 'LangGraph',
    subtitle: 'A stateful agent graph',
    tested: 'Building a graph with a branch, a retry and a pause for approval.',
    checked: 'Scored by running prepared scenarios through the graph.',
  },
  'vercel-ai-sdk': {
    label: 'Vercel AI SDK',
    subtitle: 'Streaming model features',
    tested: 'Adding a streaming answer with a tool call to a small web app.',
    checked: 'Scored against a rubric covering streaming, tool results and errors.',
  },
  temporal: {
    label: 'Temporal',
    subtitle: 'Durable workflows',
    tested: 'Writing a workflow that survives a restart and retries a failing step.',
    checked: 'Scored by stopping the worker and checking the workflow resumes.',
  },
  terraform: {
    label: 'Terraform',
    subtitle: 'Infrastructure as code',
    tested: 'Describing a small service and its storage as reusable modules.',
    checked: 'Scored on the plan output, the module layout and state handling.',
  },
  dbt: {
    label: 'dbt',
    subtitle: 'Warehouse modeling',
    tested: 'Building staged models with tests over a sample dataset.',
    checked: 'Scored on the model results, the tests and the documentation.',
  },
}

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-')

/** Each score is `[evidence label or badge id, score, days since issue]`. */
type Score<T> = [T, number, number]

function credentials(handle: string, assessments: Score<string>[], badges: Score<BadgeId>[]): SampleCredential[] {
  return [
    ...assessments.map(([title, score, issuedDaysAgo]): SampleCredential => {
      const { subtitle, ...summary } = ASSESSMENTS[title]
      return { id: `${handle}-${slug(title)}`, kind: 'assessment', title, subtitle, score, passLine: PASS_LINE, issuedDaysAgo, summary }
    }),
    ...badges.map(([badge, score, issuedDaysAgo]): SampleCredential => {
      const { label, subtitle, ...summary } = BADGE_TESTS[badge]
      const title = `${label} tool badge`
      return { id: `${handle}-${badge}`, kind: 'badge', badge, title, subtitle, score, passLine: PASS_LINE, issuedDaysAgo, summary }
    }),
  ]
}

const work = (title: string, client: string, result: string, skills: string[]): ProfileWork => ({
  title,
  client,
  result,
  skills,
})

function detail(
  handle: string,
  assessments: Score<string>[],
  badges: Score<BadgeId>[],
  entries: ProfileWork[],
  otherCredentials: string[] = [],
): [string, SampleDetail] {
  return [handle, { credentials: credentials(handle, assessments, badges), work: entries, otherCredentials }]
}

/** By handle. */
export const SAMPLE_DETAILS: Readonly<Record<string, SampleDetail>> = Object.fromEntries([
  detail(
    'ilse-varnholt',
    [['Mobile practical task', 91, 40], ['Code review sample', 84, 75]],
    [['claude-code', 88, 30], ['cursor', 79, 190]],
    [
      work('Patient scheduling app released on both app stores', 'Regional clinic group', 'Patients book and move visits from their phones, and front desk staff see the changes.', ['React Native', 'Expo', 'TypeScript']),
      work('Mobile accessibility audit', 'Community health nonprofit', 'Screen reader and contrast problems were listed, ranked and fixed with the in-house team.', ['React Native', 'TypeScript']),
    ],
  ),
  detail(
    'teodor-quillan',
    [['Mobile practical task', 87, 55]],
    [['cursor', 82, 120]],
    [
      work('Offline-first inspection app', 'Property maintenance firm', 'Inspectors record findings without a signal, and the records sync later.', ['Swift', 'Kotlin']),
      work('Push notification redesign', 'Delivery cooperative', 'Drivers get fewer, clearer alerts, grouped by route.', ['Kotlin', 'React Native']),
    ],
  ),
  detail(
    'nadia-ferrowind',
    [['Full-stack practical task', 86, 33], ['Code review sample', 78, 140]],
    [['vercel-ai-sdk', 81, 62], ['claude-code', 90, 48]],
    [
      work('Self-serve billing portal', 'Subscription software company', 'Customers update payment details and download invoices without writing to support.', ['React', 'Next.js', 'PostgreSQL']),
      work('Design system rollout', 'Online booking business', 'Shared components replaced several one-off versions of the same screens.', ['React', 'Next.js']),
    ],
  ),
  detail(
    'kofi-abernale',
    [['Full-stack practical task', 93, 70], ['Code review sample', 89, 95]],
    [['claude-code', 85, 22], ['temporal', 76, 210]],
    [
      work('Payments reconciliation service', 'Marketplace for local traders', 'Mismatched payments are flagged each morning for a person to resolve.', ['TypeScript', 'Node.js']),
      work('Led a move from a monolith to services', 'Logistics software company', 'Parts of the system now ship on their own, one at a time.', ['Node.js', 'TypeScript', 'React']),
    ],
  ),
  detail(
    'priyanka-solberg',
    [['Agent practical task', 94, 28], ['Evaluation harness review', 96, 110], ['Code review sample', 83, 160]],
    [['mcp-author', 90, 45], ['langgraph', 87, 130], ['claude-code', 92, 35]],
    [
      work('Support triage assistant with human sign-off', 'Consumer software company', 'Tickets arrive sorted with a draft reply, and a person approves each one before it goes out.', ['LLM agents', 'Evals', 'Python']),
      work('Internal tool server for an operations team', 'Freight operations team', 'Staff ask for shipment status in plain language from the assistant they already use.', ['Python', 'LLM agents']),
    ],
  ),
  detail(
    'bram-ostrowe',
    [['Agent practical task', 80, 66]],
    [['vercel-ai-sdk', 77, 150], ['temporal', 83, 90]],
    [work('Document intake workflow for an insurer', 'Mid-size insurer', 'Incoming forms are read and routed, and unclear ones go to a person.', ['TypeScript', 'LLM agents'])],
  ),
  detail(
    'yusra-halloway',
    [['Retrieval practical task', 92, 52], ['Code review sample', 86, 205]],
    [['langgraph', 79, 88]],
    [
      work('Policy search assistant with cited answers', 'Public sector agency', 'Staff get answers with a link to the policy paragraph behind each one.', ['RAG', 'Vector search', 'Python']),
      work('Healthcare records indexing project', 'Hospital network', 'Scanned records became searchable, with access limits kept in place.', ['Python', 'PostgreSQL']),
    ],
  ),
  detail(
    'mateo-ruhlander',
    [['Retrieval practical task', 83, 100], ['Code review sample', 75, 240]],
    [['claude-code', 80, 58]],
    [work('Relevance test suite for a help center', 'Home services app', 'The team checks search quality before each content or ranking change.', ['Evals', 'Vector search'])],
  ),
  detail(
    'anouk-zielinski',
    [['Data practical task', 88, 44]],
    [['dbt', 95, 175], ['temporal', 72, 230]],
    [work('Warehouse migration with no reporting downtime', 'Retail chain', 'Reports kept running while tables moved to the new warehouse in stages.', ['Data pipelines', 'PostgreSQL'])],
  ),
  detail(
    'dmitri-castellane',
    [['Platform practical task', 90, 80], ['Infrastructure review', 85, 135]],
    [['terraform', 87, 60]],
    [work('Zero-downtime release pipeline', 'Ticketing platform', 'Releases roll out in steps and roll back on failed health checks.', ['Kubernetes', 'CI/CD', 'AWS'])],
    ['Certified Kubernetes Administrator'],
  ),
  detail(
    'renske-oduya',
    [['Platform practical task', 78, 36]],
    [['terraform', 74, 145], ['claude-code', 82, 25]],
    [work('Release pipeline for a small product team', 'Early-stage software team', 'Releases that were done by hand now run from a single reviewed change.', ['CI/CD', 'AWS'])],
    ['AWS Certified Developer'],
  ),
  detail(
    'lucan-meridew',
    [['QA practical task', 89, 47], ['Code review sample', 71, 185]],
    [['cursor', 76, 102]],
    [work('Release checks for a clinic booking app', 'Regional clinic group', 'The main booking paths are tested automatically before each release.', ['Playwright', 'CI/CD'])],
  ),
])
