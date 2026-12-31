import { PassportRow } from '@nxgp/ui/passport/PassportRow'
import { longDate } from './dates'
import { SKILLS, type ProfileCredential, type TalentSkill } from './types'

const heading = 'focus-ring m-0 scroll-mt-6 text-app-h2 text-navy'

/** The skills this assessment is the evidence for. */
function supports(credential: ProfileCredential, skills: TalentSkill[]): string {
  return skills
    .filter((s) => s.evidence === credential.title)
    .map((s) => SKILLS.find((k) => k.id === s.id)!.label)
    .join(', ')
}

/** The passport rows and the evidence each one links to. Pass live credentials only. */
export function SkillPassport({ credentials, skills }: { credentials: ProfileCredential[]; skills: TalentSkill[] }) {
  if (!credentials.length) return null
  return (
    <>
      <section className="flex flex-col gap-3">
        <h2 id="passport" tabIndex={-1} className={heading}>
          Skill Passport
        </h2>
        <p className="m-0 text-app-caption text-ink-soft">The bar shows the score. The tick marks the pass line.</p>
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {credentials.map((c) => (
            <li key={c.id}>
              <PassportRow
                title={c.title}
                subtitle={c.subtitle}
                score={c.score}
                passLine={c.passLine}
                evidence={{ href: `#evidence-${c.id}`, label: 'See summary' }}
              />
            </li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="m-0 text-app-h2 text-navy">Evidence summaries</h2>
        {credentials.map((c) => (
          <div
            key={c.id}
            id={`evidence-${c.id}`}
            tabIndex={-1}
            className="focus-ring flex scroll-mt-6 flex-col gap-2 border border-line bg-surface p-4"
          >
            <h3 className="m-0 text-app-h3 text-navy">{c.title}</h3>
            <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2 text-app-small text-ink sm:grid-cols-4">
              <Fact term="What was tested" wide>
                {c.summary.tested}
              </Fact>
              <Fact term="How it was checked" wide>
                {c.summary.checked}
              </Fact>
              <Fact term="Score">{`${c.score} of 100, pass line ${c.passLine}`}</Fact>
              <Fact term="Issued">{longDate(c.issuedAt)}</Fact>
              <Fact term="Expires">{longDate(c.expiresAt)}</Fact>
              {c.kind === 'assessment' && <Fact term="Supports">{supports(c, skills)}</Fact>}
            </dl>
            <a
              href="#passport"
              className="focus-ring inline-flex min-h-touch items-center self-start text-app-small font-medium text-accent hover:text-navy"
            >
              Back to Skill Passport<span className="sr-only">{` from ${c.title}`}</span>
            </a>
          </div>
        ))}
      </section>
    </>
  )
}

/** `wide` takes the whole row; the short facts sit side by side. */
function Fact({ term, wide, children }: { term: string; wide?: boolean; children: string }) {
  return (
    <div className={wide ? 'col-span-full min-w-0' : 'min-w-0'}>
      <dt className="text-app-caption text-ink-soft">{term}</dt>
      <dd className="m-0">{children}</dd>
    </div>
  )
}
