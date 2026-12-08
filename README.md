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

Leave both unset in Production until launch. In Preview, set `EXCHANGE_ENABLED` to `true` now,
but hold off on `VITE_EXCHANGE_ENABLED` until the marketing site rewrites `/exchange` to the
Exchange (NXGP-83); until then the tab leads to the marketing 404. Vercel applies an env var
change only to new deployments, so redeploy a project after changing its variable.
Locally, copy each app's `.env.example` to `.env.local`. Check builds with
`pnpm --filter nxgp-web run check:exchange -- --expect=off|on` and
`pnpm --filter exchange run check:flag`.
