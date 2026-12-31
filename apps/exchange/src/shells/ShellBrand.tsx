import type { ShellKind } from './nav'
import { SHELLS } from './nav'

/**
 * The shells' brand: text only for now. The logo comes with the public header and footer.
 * A link to the shell's first page, with a 44px target. On the dark sidebars the text is light,
 * and the Nx Ops shell adds its label under the link.
 */
export function ShellBrand({ kind }: { kind: ShellKind }) {
  const dark = kind !== 'client'
  const link = (
    <a
      href={SHELLS[kind].base}
      className={
        dark
          ? 'focus-ring inline-flex min-h-touch items-center text-app-body font-medium text-surface'
          : 'focus-ring inline-flex min-h-touch items-center text-app-body font-medium text-navy'
      }
    >
      Nx Exchange
    </a>
  )
  if (kind !== 'ops') return link
  return (
    <div className="flex flex-col items-start">
      {link}
      <span className="label-app text-peri">Nx Ops</span>
    </div>
  )
}
