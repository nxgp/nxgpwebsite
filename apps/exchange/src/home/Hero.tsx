import { Button } from '@nxgp/ui/basic/Button'
import { Field } from '@nxgp/ui/basic/Field'
import { ExampleShortlist } from './ExampleShortlist'
import { TALENT_HREF, container, hero, searchHref } from './content'

export function Hero() {
  return (
    <section
      aria-labelledby="hero-title"
      className="bg-navy bg-[repeating-linear-gradient(90deg,color-mix(in_srgb,var(--color-peri)_8%,transparent)_0_2px,transparent_2px_22px)] text-bg"
    >
      <div
        className={`${container} grid grid-cols-[minmax(0,1fr)] gap-12 py-12 sm:py-20 xl:grid-cols-[minmax(0,1fr)_minmax(0,400px)] xl:items-center xl:gap-14`}
      >
        <div className="flex min-w-0 flex-col gap-6">
          <p className="label-app m-0 text-peri">{hero.label}</p>
          <h1
            id="hero-title"
            className="m-0 text-balance text-(length:--fs-display) font-medium leading-[1.08] tracking-[-0.035em]"
          >
            {hero.title} <span className="block text-peri">{hero.titleAccent}</span>
          </h1>
          <p className="m-0 max-w-[56ch] text-(length:--fs-large) leading-relaxed text-haze">{hero.lead}</p>
          {/* A white panel: the field's label and focus ring are made for light surfaces. */}
          <form
            role="search"
            method="get"
            action={TALENT_HREF}
            className="flex max-w-[680px] flex-col gap-3 bg-surface p-4 text-ink sm:flex-row sm:items-start"
          >
            <Field
              label={hero.search.label}
              help={hero.search.help}
              name="q"
              type="search"
              maxLength={200}
              autoComplete="off"
              className="min-w-0 sm:flex-1"
            />
            {/* The top margin is the label's height and gap, so the button lines up with the input. */}
            <Button type="submit" className="sm:mt-6">
              {hero.search.submit}
            </Button>
          </form>
          <div className="focus-ring-on-dark flex flex-col gap-3">
            <p id="example-searches" className="label-app m-0 text-mist">
              {hero.examplesLabel}
            </p>
            <ul aria-labelledby="example-searches" className="m-0 flex list-none flex-wrap gap-2 p-0">
              {hero.examples.map((query) => (
                <li key={query}>
                  <a
                    href={searchHref(query)}
                    className="focus-ring inline-flex min-h-touch items-center border border-mist/40 px-3 py-1 text-app-caption text-haze hover:border-peri hover:text-surface"
                  >
                    {query}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <ExampleShortlist />
      </div>
    </section>
  )
}
