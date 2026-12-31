import { container } from '../home/content'
import { stages } from './content'

export function Stages() {
  return (
    <section aria-labelledby="stages-title" className={`${container} py-16`}>
      <h2 id="stages-title" className="mt-0 mb-3 text-app-h1 text-navy">
        {stages.title}
      </h2>
      <p className="mt-0 mb-7 max-w-[70ch] text-app-body leading-relaxed text-ink-soft">{stages.lead}</p>
      <ol className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-4 p-0 md:grid-cols-2 lg:grid-cols-3">
        {stages.items.map((stage, i) => (
          <li key={stage.title} className="flex min-w-0 flex-col gap-3 border border-line bg-surface p-5">
            {/* The list already numbers the stages for screen readers. */}
            <span aria-hidden="true" className="label-app text-accent">
              {String(i + 1).padStart(2, '0')}
            </span>
            <h3 className="m-0 text-app-h3 text-navy">{stage.title}</h3>
            <p className="m-0 text-app-small leading-relaxed text-ink">{stage.body}</p>
            <dl className="mt-auto mb-0 flex flex-col gap-3 border-t border-line pt-3">
              <div>
                <dt className="label-app text-ink-soft">{stages.whoLabel}</dt>
                <dd className="mt-1 ml-0 text-app-small leading-relaxed text-navy">{stage.who}</dd>
              </div>
              <div>
                <dt className="label-app text-ink-soft">{stages.profileLabel}</dt>
                <dd className="mt-1 ml-0 text-app-small leading-relaxed text-navy">{stage.profile}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ol>
    </section>
  )
}
