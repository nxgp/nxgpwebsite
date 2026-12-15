import type { HTMLAttributes } from 'react'
import { cn } from '../../lib/cn'

export type AvatarSize = 32 | 40 | 48
export type AvatarTone = 'wash' | 'navy'

export type AvatarProps = {
  name: string
  /** Overrides the initials derived from `name`. */
  initials?: string
  size?: AvatarSize
  tone?: AvatarTone
  /** Hide from assistive tech when the name is shown next to the avatar. */
  decorative?: boolean
} & Omit<HTMLAttributes<HTMLSpanElement>, 'children'>

const sizes: Record<AvatarSize, string> = {
  32: 'size-8 text-app-caption',
  40: 'size-10 text-app-body',
  48: 'size-12 text-app-h3',
}

const tones: Record<AvatarTone, string> = {
  wash: 'bg-wash text-accent',
  navy: 'bg-navy text-surface',
}

/** First letter of the first and last word, uppercase, at most two. */
function deriveInitials(name: string): string {
  const letters = name
    .split(/\s+/)
    .map((word) => word.match(/[\p{L}\p{N}]/u)?.[0] ?? '')
    .filter(Boolean)
  const picked = letters.length > 1 ? [letters[0], letters[letters.length - 1]] : letters
  return picked.join('').toUpperCase()
}

/** Square initials until photos are approved. */
export function Avatar({
  name,
  initials,
  size = 40,
  tone = 'wash',
  decorative = false,
  className,
  ...rest
}: AvatarProps) {
  const text = (initials ?? deriveInitials(name)).toUpperCase()
  return (
    <span
      {...rest}
      {...(decorative
        ? { 'aria-hidden': true as const }
        : { role: 'img', 'aria-label': name })}
      className={cn(
        'inline-grid shrink-0 place-items-center font-medium',
        sizes[size],
        tones[tone],
        className,
      )}
    >
      <span aria-hidden="true">{text}</span>
    </span>
  )
}
