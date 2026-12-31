import { container, vetting } from './content'

export function VettingSteps() {
  return (
    <section aria-labelledby="vetting-title" className={`${container} py-16`}>
      <p className="label-app mt-0 mb-3.5 text-accent">{vetting.label}</p>
      <h2 id="vetting-title" className="mt-0 mb-7 text-app-h1 text-navy">
        {vetting.title}
      </h2>
      {/* Flex, not a grid, so a short last row has no empty cell. */}
      <ol className="m-0 flex list-none flex-wrap border-t border-l border-line p-0">
        {vetting.steps.map((step, i) => (
          <li
            key={step.title}
            className="flex min-w-0 flex-[1_1_200px] flex-col lg:flex-1 gap-2 border-r border-b border-line bg-surface p-5"
          >
            {/* The list already numbers the steps for screen readers. */}
            <span aria-hidden="true" className="label-app text-accent">
              {String(i + 1).padStart(2, '0')}
            </span>
            <h3 className="m-0 text-app-body font-medium text-navy">{step.title}</h3>
            <p className="m-0 text-app-small leading-relaxed text-ink-soft">{step.body}</p>
          </li>
        ))}
      </ol>
      <p className="mt-4 mb-0">
        <a
          href={vetting.link.href}
          className="focus-ring inline-block min-h-touch py-3 text-app-body font-medium text-accent hover:underline"
        >
          {vetting.link.label}
          <span aria-hidden="true">&nbsp;→</span>
        </a>
      </p>
    </section>
  )
}
