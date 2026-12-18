# nxgp.io

Monorepo for the NX Growth Partners site and Nx Exchange.

| Path | What | Deploys |
|---|---|---|
| `apps/web` | nxgp.io marketing site (Vite, React 19, Tailwind v4, prerendered). See [its README](apps/web/README.md) | Vercel project with Root Directory `apps/web` |
| `apps/exchange` | Nx Exchange (Next.js App Router, served under `/exchange`) | Its own Vercel project with Root Directory `apps/exchange` |
| `packages/*` | Shared packages (tokens, UI), added as they land | — |

## Setup

Requires Node 22 and pnpm (version pinned in `package.json` → `packageManager`).

```bash
pnpm install          # whole workspace, from the repo root
pnpm run lint         # all apps, via Turborepo
pnpm run typecheck
pnpm run test
pnpm run build
```

Run one app with `pnpm --filter nxgp-web dev` (http://localhost:5173) or
`pnpm --filter exchange dev` (http://localhost:3000/exchange).

## The `exchange` flag

One flag hides the whole Exchange until launch. Anything but `true`, including unset, is off.

| Vercel project | Variable | Read | Off |
|---|---|---|---|
| Marketing (`apps/web`) | `VITE_EXCHANGE_ENABLED` | at build time | no Exchange tab in the nav, the drawer or any prerendered page |
| Exchange (`apps/exchange`) | `EXCHANGE_ENABLED` | per request, from the deployment's env | every Exchange path, API routes included, answers 404 |

Leave both unset in Production until launch. In Preview set both to `true`, but only after the microfrontends group is set up. Vercel applies an
env var change only to new deployments, so redeploy a project after changing its variable.

**Routing.** nxgp.io uses Vercel microfrontends. `apps/web/microfrontends.json` makes the
marketing project (`nxgpwebsite`) the default app and sends `/exchange` and `/exchange/:path*`
to the Exchange project `nxgp-exchange`. The Exchange keeps `basePath: '/exchange'` and is
deliberately not wrapped with `withMicrofrontends`, which doesn't support `basePath`. Marketing
Previews reach an Exchange Preview through the group's Fallback Environment ("Same
Environment"). Production always reaches the Exchange's Production deployment, where the flag is
unset, so every `/exchange` path answers 404. `nxgp-exchange` is a proposed name and must match
the Vercel project; if the project gets a different name, rename the key in
`microfrontends.json` and in `apps/web/scripts/check-microfrontends.mjs`. Check the routing with
`pnpm --filter nxgp-web run check:microfrontends`.

**App shell previews.** With the flag on, `/exchange/shells/client`, `/exchange/shells/developer`
and `/exchange/shells/ops` show the three app shells with placeholder pages; add `?state=loading` or
`?state=error` to see those states. They are temporary: flag-gated and noindex like every Exchange
path, and removed before launch, once the shells are mounted on their real routes.

Locally, copy each app's `.env.example` to `.env.local`. Check builds with
`pnpm --filter nxgp-web run check:exchange -- --expect=off|on` and
`pnpm --filter exchange run check:flag`.
