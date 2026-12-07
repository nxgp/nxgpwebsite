// The Exchange's own entry points. They live in this app, not on the marketing
// site, so the `exchange` flag that 404s the app covers them too. Each points at
// /exchange until its story adds the real page; otherwise unstyled until the app shells.
const entryPoints = [
  { label: 'Apply as a developer', href: '/exchange' },
  { label: 'Sign in', href: '/exchange' },
  { label: 'Post a brief', href: '/exchange' },
]

// The one bit of styling: a 44px-tall touch target on each link.
const target = { display: 'inline-block', lineHeight: '44px' }

export function ExchangeHeader() {
  return (
    <header>
      <nav aria-label="Exchange">
        <ul>
          {entryPoints.map((e) => (
            <li key={e.label}>
              <a href={e.href} style={target}>
                {e.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  )
}
