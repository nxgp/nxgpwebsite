import { container, trust } from './content'

export function Trust() {
  return (
    <section aria-labelledby="trust-title" className="border-t border-line bg-cloud">
      <div className={`${container} grid grid-cols-[minmax(0,1fr)] items-start gap-8 py-16 sm:grid-cols-2 lg:grid-cols-4`}>
        <div>
          <p className="label-app mt-0 mb-3.5 text-accent">{trust.label}</p>
          <h2 id="trust-title" className="m-0 text-app-h1 leading-tight text-navy">
            {trust.title}
          </h2>
        </div>
        {trust.items.map((item) => (
          <div key={item.title} className="flex min-w-0 flex-col gap-2">
            <h3 className="m-0 text-app-body font-medium text-navy">{item.title}</h3>
            <p className="m-0 text-app-small leading-relaxed text-ink-soft">{item.body}</p>
          </div>
        ))}
      </div>
    </section>
  )
}
