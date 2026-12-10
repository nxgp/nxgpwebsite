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

## Accessibility checks

Every component test renders each state and calls `expectNoAxeViolations` from `src/test/axe.ts`, which runs
axe-core. The `color-contrast` rule is off there because jsdom cannot compute colours, so contrast can be checked
in Storybook: the a11y addon runs axe in a real browser on every story and shows the results in its
panel (it does not fail the build). Keyboard behaviour is tested with
`@testing-library/user-event`. The Storybook toolbar offers 360, 768, 1024 and 1440 px viewports.

## Components

`basic`:

- `Button`: primary, secondary and text variants, `md` and `sm` sizes, disabled. Renders `<a>` with `href`, otherwise `<button>`.
- `TierBadge`: Verified, Certified and Nx Core.
- `StatusPill`: ok, warn, info, neutral and danger, always with a word.
- `Chip`: default, verified skill and Scout-set filter (editable and removable).
- `Avatar`: square initials in 32, 40 and 48 px.
- `Field`: label above, help or error below, as an input or a textarea.

`passport`:

- `PassportRow`: score bar with a pass-line tick and an evidence link. Renders nothing without evidence.
- `Tracker` and `TrackerStep`: done, current and upcoming onboarding steps, with room for expanded content.
