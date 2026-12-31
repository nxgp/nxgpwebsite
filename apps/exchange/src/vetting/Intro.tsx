import { Button } from '@nxgp/ui/basic/Button'
import { container } from '../home/content'
import { browse, intro } from './content'

export function Intro() {
  return (
    <section
      aria-labelledby="intro-title"
      className="focus-ring-on-dark bg-navy bg-[repeating-linear-gradient(90deg,color-mix(in_srgb,var(--color-peri)_8%,transparent)_0_2px,transparent_2px_22px)] text-bg"
    >
      <div className={`${container} flex flex-col gap-6 py-12 sm:py-20`}>
        <p className="label-app m-0 text-peri">{intro.label}</p>
        <h1
          id="intro-title"
          className="m-0 max-w-[20ch] text-balance text-(length:--fs-display) font-medium leading-[1.08] tracking-[-0.035em]"
        >
          {intro.title} <span className="block text-peri">{intro.titleAccent}</span>
        </h1>
        <p className="m-0 max-w-[60ch] text-(length:--fs-large) leading-relaxed text-haze">{intro.lead}</p>
        {/* The primary button turns navy on hover, so on navy it keeps a peri edge. */}
        <Button href={browse.href} className="self-start hover:border-peri!">
          {browse.label}
        </Button>
      </div>
    </section>
  )
}
