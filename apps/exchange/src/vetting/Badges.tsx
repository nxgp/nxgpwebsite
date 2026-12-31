import { Button } from '@nxgp/ui/basic/Button'
import { TierBadge } from '@nxgp/ui/basic/TierBadge'
import { container } from '../home/content'
import { badges, browse } from './content'

const card = 'flex min-w-0 flex-col items-start gap-3 border border-line bg-surface p-5'
// The badge or label sits inside the heading, so each tagline is announced with what it describes.
const title = 'm-0 flex flex-col items-start gap-3 text-app-body font-medium text-navy'
const body = 'm-0 text-app-small leading-relaxed text-ink-soft'

export function Badges() {
  const { tools, staying } = badges
  return (
    <section aria-labelledby="badges-title" className={`${container} py-16`}>
      <h2 id="badges-title" className="mt-0 mb-7 text-app-h1 text-navy">
        {badges.title}
      </h2>
      <ul className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-4 p-0 md:grid-cols-2 xl:grid-cols-4">
        {badges.tiers.map((item) => (
          <li key={item.tier} className={card}>
            <h3 className={title}>
              <TierBadge tier={item.tier} /> <span>{item.tagline}</span>
            </h3>
            <p className={body}>{item.body}</p>
          </li>
        ))}
        <li className={card}>
          <h3 className={title}>
            <span className="label-app inline-block py-1 text-accent">{tools.label}</span> <span>{tools.tagline}</span>
          </h3>
          <p className={body}>{tools.body}</p>
        </li>
      </ul>
      <div className="mt-10 flex max-w-[70ch] flex-col items-start gap-3">
        <h3 className="m-0 text-app-h2 text-navy">{staying.title}</h3>
        <p className="m-0 text-app-body leading-relaxed text-ink-soft">{staying.body}</p>
        <Button variant="secondary" href={browse.href} className="mt-3">
          {browse.label}
        </Button>
      </div>
    </section>
  )
}
