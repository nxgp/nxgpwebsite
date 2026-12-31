import { Button } from '@nxgp/ui/basic/Button'
import { HOME_HREF, header } from '../home/content'
import { Logo } from '../home/Logo'
import { CurrentPageHeader } from './CurrentPageHeader'

// The public header. The entry points live in this app, not on the marketing site, so the
// `exchange` flag that 404s the app covers them too.
export function ExchangeHeader() {
  const { apply, signIn, postBrief } = header
  return (
    <CurrentPageHeader
      // Extra side padding on wide screens keeps the bar on the page's 1280px container.
      className="px-[max(0px,calc((100%_-_1280px)/2))]"
      brand={
        <a href={HOME_HREF} aria-label={header.brandName} className="focus-ring inline-flex min-h-touch items-center gap-3">
          <Logo className="h-6 w-auto text-navy sm:h-7" />
          <span className="label-app border-l border-hairline pl-3 text-accent">{header.product}</span>
        </a>
      }
      navLabel={header.navLabel}
      navItems={header.nav}
      menuActions={
        <>
          <Button variant="text" href={apply.href}>
            {apply.label}
          </Button>
          <Button variant="text" href={signIn.href}>
            {signIn.label}
          </Button>
          <Button variant="secondary" href={postBrief.href}>
            {postBrief.label}
          </Button>
        </>
      }
    />
  )
}
