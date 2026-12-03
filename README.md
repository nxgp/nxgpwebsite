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
