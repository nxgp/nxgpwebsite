// PLACEHOLDER (NXGP-20-ui-setup): proves stories, tests and the Exchange import work. NXGP-20-ui-basic deletes this folder.
import { cn } from '../../lib/cn'

export function Smoke({ label, tone = 'default' }: { label: string; tone?: 'default' | 'ok' }) {
  return (
    <span
      data-testid="smoke"
      className={cn(
        'inline-block border border-line px-sp-8 py-sp-4 text-app-small text-ink',
        tone === 'ok' && 'border-status-ok bg-status-ok-fill text-status-ok',
      )}
    >
      {label}
    </span>
  )
}
