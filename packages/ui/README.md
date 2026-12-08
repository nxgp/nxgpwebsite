# @nxgp/ui

Shared components for the apps in this repo, with Storybook. Components come from
the "Components for `@nxgp/ui`" section of `docs/exchange/EXCHANGE.md` (internal, not in this repo).

## Groups and import paths

`basic`, `passport`, `assistant`, `layout`, `states`, `shells` and `lib`. Imports look like
`@nxgp/ui/basic/Button` and `@nxgp/ui/lib/cn`. Every export points at TypeScript source, so there is no build step
and no `src/index.ts` barrel.

## Adding a component

Create `src/<group>/<Name>/` containing:

- `<Name>.tsx`
- `index.ts` (`export { Name } from './Name'`)
- `<Name>.stories.tsx`, covering every state the design shows
- `<Name>.test.tsx`

Never edit `package.json`, add index barrels or change the Storybook config: the wildcard exports and the
stories glob pick the new folder up.

## Styling

Token classes from `@nxgp/tokens` only. No hex values and no arbitrary colours. Join classes with `cn`
from `@nxgp/ui/lib/cn`.

## Commands

From the repo root: `pnpm run test`, `pnpm run lint`, `pnpm run typecheck` and `pnpm run build-storybook`.
The `storybook` dev script runs inside the package.

## Consuming apps

Import `@nxgp/ui/source.css` after the tokens so Tailwind generates the classes the components use.
Next apps must list `@nxgp/ui` in `transpilePackages`.

## Placeholder

`src/basic/Smoke` is a placeholder that NXGP-20-ui-basic removes.
