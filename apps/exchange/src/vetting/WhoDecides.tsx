import { container } from '../home/content'
import { decisions } from './content'

const panel = 'flex min-w-0 flex-col gap-4 p-6 sm:p-8'
const list = 'm-0 flex list-disc flex-col gap-2 pl-5 text-app-body leading-relaxed'

export function WhoDecides() {
  const { ai, people } = decisions
  return (
    <section aria-labelledby="decisions-title" className="border-y border-line bg-cloud">
      <div className={`${container} py-16`}>
        <h2 id="decisions-title" className="mt-0 mb-3 text-app-h1 text-navy">
          {decisions.title}
        </h2>
        <p className="mt-0 mb-7 max-w-[70ch] text-app-body leading-relaxed text-ink-soft">{decisions.lead}</p>
        <div className="grid grid-cols-[minmax(0,1fr)] border border-navy md:grid-cols-2">
          <div className={`${panel} bg-surface`}>
            <h3 className="m-0 text-app-h2 text-navy">{ai.title}</h3>
            <ul className={`${list} text-ink`}>
              {ai.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <div className={`${panel} bg-navy`}>
            <h3 className="m-0 text-app-h2 text-surface">{people.title}</h3>
            <ul className={`${list} text-haze`}>
              {people.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  )
}
