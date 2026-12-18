import type { ReactNode } from 'react'
import type { ShellKind } from './nav'

/** The PageHeader size each shell uses: a stacked heading, or the white bar on Nx Ops pages. */
export function headerSize(kind: ShellKind): 'page' | 'bar' {
  return kind === 'ops' ? 'bar' : 'page'
}

const padding = 'px-4 sm:px-6 lg:px-8'
// PageHeader size="bar" has a fixed px-7 (28px), so the Nx Ops body uses the same.
const barPadding = 'px-7'

/**
 * The page area inside a shell's `<main>`: the page header slot, then the body, with the
 * shell's padding. On client and developer pages the header sits in the padded column; on Nx
 * Ops pages the bar header runs edge to edge above a body padded to match it (px-7).
 */
export function ShellPage({ kind, header, children }: { kind: ShellKind; header?: ReactNode; children: ReactNode }) {
  if (headerSize(kind) === 'bar') {
    return (
      <>
        {header}
        <div className={`flex flex-col gap-6 py-6 ${barPadding}`}>{children}</div>
      </>
    )
  }
  return (
    <div className={`flex flex-col gap-6 py-8 ${padding}`}>
      {header}
      {children}
    </div>
  )
}
