// All copy and link targets for the public Exchange home page, header and footer (NXGP-39).

// The app has basePath /exchange. Every link is a plain <a>: paths inside the app are written in
// full, and links that leave it are absolute https URLs so they never gain the base path.
export const HOME_HREF = '/exchange'
export const TALENT_HREF = '/exchange/talent'
export const TRUST_HREF = '/exchange/trust'
export const SITE_URL = 'https://nxgp.io/'
export const DISCUSS_URL = 'https://nxgp.io/discuss-a-project'
export const PRIVACY_URL = 'https://nxgp.io/privacy'

export const searchHref = (query: string) => `${TALENT_HREF}?q=${encodeURIComponent(query)}`

/** The page's content width and side padding, shared by the sections and the footer. */
export const container = 'mx-auto w-full max-w-[1280px] px-4 sm:px-6 lg:px-8'

export const meta = {
  siteName: 'Nx Exchange',
  title: 'Nx Exchange | Vetted contract developers',
  description:
    'Find senior contract developers vetted by Nx Growth Partners through ID checks, skills tests, a build challenge and a live interview.',
  url: 'https://nxgp.io/exchange',
  image: { url: 'https://nxgp.io/og.png', width: 1200, height: 630, alt: 'Nx Growth Partners logo' },
}

export const header = {
  brandName: 'Nx Growth Partners Exchange, Nx Exchange home',
  product: 'Exchange',
  navLabel: 'Exchange',
  // `path` is what usePathname returns for the page: it leaves out the base path.
  nav: [
    { label: 'Talent', href: TALENT_HREF },
    { label: 'How vetting works', href: TRUST_HREF, path: '/trust' },
  ],
  // Each points at the home page until its story adds the real page.
  apply: { label: 'Apply as a developer', href: HOME_HREF },
  signIn: { label: 'Sign in', href: HOME_HREF },
  postBrief: { label: 'Post a brief', href: HOME_HREF },
}

export const footer = {
  brandName: 'Nx Growth Partners, Nx Exchange home',
  navLabel: 'Footer',
  links: [
    { label: 'Talent', href: TALENT_HREF },
    { label: 'How vetting works', href: TRUST_HREF },
    { label: 'nxgp.io', href: SITE_URL },
    { label: 'Privacy', href: PRIVACY_URL },
  ],
}

export const hero = {
  label: 'Nx Exchange · by Nx Growth Partners',
  title: 'Vetted contract developers.',
  titleAccent: 'Backed by NXGP.',
  lead: 'Tell us who you need and browse senior developers. Each one has test results, a build challenge and an NXGP interview behind them.',
  search: {
    label: 'Who are you looking for?',
    help: 'For example: React Native developer for a patient app',
    submit: 'Find developers',
  },
  examplesLabel: 'Example searches',
  examples: [
    'React Native developer for a patient app',
    'Data engineer who knows dbt',
    'Next.js and TypeScript developer',
    'Terraform and AWS engineer',
  ],
}

export const shortlist = {
  heading: 'Example shortlist',
  chip: 'Example',
  people: [
    { name: 'Maya R.', role: 'React Native', tier: 'core' },
    { name: 'Tomás V.', role: 'React Native', tier: 'core' },
    { name: 'Ade O.', role: 'Full-stack mobile', tier: 'certified' },
  ],
  note: 'Invented people, shown as an example.',
} as const

export const ways = {
  label: 'Three ways to buy',
  title: 'Hire developers, buy software,',
  titleAccent: 'or let NXGP run it.',
  talent: {
    kicker: '01 · Talent',
    title: 'Hire a contract developer',
    body: 'Senior developers across seven tracks. Search by skill, tier and availability.',
    link: { label: 'Browse talent', href: TALENT_HREF },
  },
  // Not open yet: no link.
  software: {
    kicker: '02 · Software',
    title: 'Buy certified AI',
    body: 'Agents, MCP servers and components, checked by NXGP before they are listed.',
    chip: 'Not open yet',
  },
  led: {
    kicker: '03 · NXGP-led',
    title: 'Have NXGP run it',
    body: 'NXGP places and manages the developers and is accountable for delivery.',
    link: { label: 'Talk to NXGP', href: DISCUSS_URL },
  },
}

export const vetting = {
  label: 'Vetting',
  title: 'After the application, five steps before anyone is listed',
  steps: [
    { title: 'ID and liveness', body: 'Document, selfie and sanctions check before any test.' },
    { title: 'AI-assisted screen', body: 'Coding agents are allowed and logged. We score how they use them.' },
    { title: 'Build challenge', body: 'Ship a feature in a real repo against hidden tests.' },
    { title: 'Live defense', body: 'Explain their own code to an NXGP engineer on camera.' },
    { title: 'Certified', body: 'A person at NXGP makes the final decision. Listed with a Skill Passport.' },
  ],
  link: { label: 'See all six stages, including the application', href: TRUST_HREF },
}

export const trust = {
  label: 'Trust',
  title: 'Evidence behind every developer.',
  items: [
    {
      title: 'Reviews from paid work only',
      body: "Neither side sees the other's review before both are in or the review period ends.",
    },
    {
      title: 'Every badge shows its evidence',
      body: 'Each badge links to what is behind it, such as a test result or interview summary.',
    },
    {
      title: 'People make the decisions',
      body: 'AI helps NXGP draft and check. A person decides who is certified, and makes any decision to reject or remove a developer.',
    },
  ],
}
