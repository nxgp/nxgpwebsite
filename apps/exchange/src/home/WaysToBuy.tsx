import { Chip } from '@nxgp/ui/basic/Chip'
import { container, ways } from './content'

// The cards are not links: the chamfer's clip-path would cut off a focus outline. Each card holds
// its own link instead.
const card = 'chamfer-tr flex min-w-0 flex-col items-start gap-3 p-8'
const title = 'm-0 text-app-h2'
const body = 'm-0 text-app-body leading-relaxed'
const link = 'focus-ring mt-auto inline-flex min-h-touch items-center text-app-body font-medium hover:underline'
const arrow = <span aria-hidden="true">&nbsp;→</span>

export function WaysToBuy() {
  const { talent, software, led } = ways
  return (
    <section aria-labelledby="ways-title" className={`${container} pt-16 pb-6 sm:pt-20`}>
      <p className="label-app mt-0 mb-3.5 text-accent">{ways.label}</p>
      <h2
        id="ways-title"
        className="mt-0 mb-10 text-balance text-(length:--fs-h2) font-medium leading-[1.1] tracking-[-0.03em] text-navy"
      >
        {ways.title} <span className="block text-accent">{ways.titleAccent}</span>
      </h2>
      <ul className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-5 p-0 lg:grid-cols-3">
        <li className={`${card} bg-wash`}>
          <p className="label-app m-0 text-accent">{talent.kicker}</p>
          <h3 className={`${title} text-navy`}>{talent.title}</h3>
          <p className={`${body} text-ink-soft`}>{talent.body}</p>
          <a href={talent.link.href} className={`${link} text-accent`}>
            {talent.link.label}
            {arrow}
          </a>
        </li>
        <li className={`${card} bg-wash`}>
          <p className="label-app m-0 text-accent">{software.kicker}</p>
          <h3 className={`${title} text-navy`}>{software.title}</h3>
          <p className={`${body} text-ink-soft`}>{software.body}</p>
          <Chip label={software.chip} className="mt-auto" />
        </li>
        <li className={`${card} focus-ring-on-dark bg-navy`}>
          <p className="label-app m-0 text-mist">{led.kicker}</p>
          <h3 className={`${title} text-surface`}>{led.title}</h3>
          <p className={`${body} text-haze`}>{led.body}</p>
          <a href={led.link.href} className={`${link} text-surface`}>
            {led.link.label}
            {arrow}
          </a>
        </li>
      </ul>
    </section>
  )
}
