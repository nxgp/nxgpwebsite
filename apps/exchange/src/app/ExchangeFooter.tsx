import { HOME_HREF, container, footer } from '../home/content'
import { Logo } from '../home/Logo'

export function ExchangeFooter() {
  return (
    <footer className="focus-ring-on-dark bg-navy text-haze">
      <div className={`${container} flex flex-wrap items-center justify-between gap-6 py-12`}>
        <a href={HOME_HREF} aria-label={footer.brandName} className="focus-ring inline-flex min-h-touch items-center">
          <Logo className="h-7 w-auto text-bg" />
        </a>
        <nav aria-label={footer.navLabel}>
          <ul className="m-0 flex list-none flex-wrap gap-6 p-0 text-app-small">
            {footer.links.map((item) => (
              <li key={item.label}>
                <a
                  href={item.href}
                  className="focus-ring inline-flex min-h-touch min-w-touch items-center hover:text-surface hover:underline"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  )
}
