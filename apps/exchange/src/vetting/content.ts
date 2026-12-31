// All copy for the public "How vetting works" page (NXGP-39). Link targets, the social image and
// the titles of stages 2 to 6 come from the home page's content, so they cannot drift apart.
import { TALENT_HREF, meta as homeMeta, vetting } from '../home/content'

export const meta = {
  siteName: homeMeta.siteName,
  title: 'How vetting works | Nx Exchange',
  description:
    'The six stages developers go through before Nx Growth Partners lists them, where AI helps, what people decide, and what each tier and badge means.',
  url: 'https://nxgp.io/exchange/trust',
  image: homeMeta.image,
}

export const browse = { label: 'Browse talent', href: TALENT_HREF }

export const intro = {
  label: 'How vetting works',
  title: 'Six stages to certification.',
  titleAccent: 'A person makes the final decision.',
  lead: 'Every developer applies, then goes through five more stages, from an ID check to a live interview. Some early checks are automatic. A person at NXGP decides who is certified, and makes any decision to reject or remove a developer.',
}

const [idAndLiveness, screen, buildChallenge, liveDefense, certified] = vetting.steps

export const stages = {
  title: 'The six stages',
  lead: 'The application comes first. Then come the five steps every developer completes before being listed.',
  whoLabel: 'Who decides',
  profileLabel: 'On the profile',
  items: [
    {
      title: 'Application',
      body: 'Developers pick a track and share their résumé, work history and code. AI helps fill in the form.',
      who: 'Automatic checks, with spot checks by NXGP.',
      profile: 'Work history',
    },
    {
      title: idAndLiveness.title,
      body: 'An ID document, a matching live selfie and a sanctions check, all before any test. We also check location.',
      who: 'Automatic checks. Anything flagged goes to a person at NXGP.',
      profile: 'ID verified, location verified',
    },
    {
      title: screen.title,
      body: 'A skills test in their track. Coding agents are allowed and logged. We score the fundamentals and how they use AI.',
      who: 'Scored automatically against a pass line. A person at NXGP makes any decision to reject.',
      profile: 'Skills and AI fluency scores',
    },
    {
      title: buildChallenge.title,
      body: 'Ship a feature in a real repo against hidden tests. We also look at code quality, their own tests and a short design note.',
      who: 'Hidden tests, plus a review by a person at NXGP.',
      profile: 'Build challenge score',
    },
    {
      title: liveDefense.title,
      body: 'Explain their own code, and the trade-offs they made, to an NXGP engineer on camera.',
      who: 'An NXGP engineer.',
      profile: 'Interviewed by NXGP, with a summary',
    },
    {
      title: certified.title,
      body: 'A reviewer at NXGP looks at all the evidence and decides whether to certify the developer.',
      who: "A person at NXGP. AI doesn't certify or reject anyone.",
      profile: 'Tier badge and re-certification date',
    },
  ],
}

export const decisions = {
  title: 'Where AI helps, and where people decide',
  lead: "Some checks are automatic, such as scoring a test against a pass line. They can move a developer forward. They can't reject anyone.",
  ai: {
    title: 'AI helps',
    items: [
      'Fill in applications from a résumé and past work',
      'Draft interview notes and a summary of the evidence for reviewers',
      'Check that claims on a profile have a source',
      'Point out what a person should look at',
    ],
  },
  people: {
    title: 'People at NXGP decide',
    items: [
      'Who is certified',
      'Any decision to reject or remove a developer',
      'Any decision to lower a tier, or to pause or remove a profile after a review',
      'The result of every live defense',
      'Whether a profile is ready for clients to see',
    ],
  },
}

export const badges = {
  title: 'What the tiers and tool badges mean',
  tiers: [
    {
      tier: 'verified',
      tagline: 'Passed the ID check and skills screen',
      body: "Can go on to the build challenge. Not listed, so clients don't see them in search.",
    },
    {
      tier: 'certified',
      tagline: 'Completed all six stages',
      body: 'Listed in search, with a Skill Passport that shows the evidence.',
    },
    {
      tier: 'core',
      tagline: 'Proven on the Exchange',
      body: "A Certified developer with a record of paid work here, strong client reviews and no upheld disputes, who has signed NXGP's delivery standards. Can be chosen for NXGP-led work.",
    },
  ],
  tools: {
    label: 'Tool badges',
    tagline: 'Current with a specific tool',
    body: 'Earned by passing a practical task with that tool. A clear pass can earn the badge automatically, and a person reviews anything else. Badges expire, and developers retake the task to renew them.',
  },
  staying: {
    title: 'Staying listed',
    body: "Certification isn't permanent. Developers repeat the skills and liveness checks on a schedule. If one is overdue, their profile is hidden from search automatically until it's done. Low ratings or an upheld dispute lead to a review by a person at NXGP.",
  },
} as const
