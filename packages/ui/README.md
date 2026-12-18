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

On navy or black surfaces, put `focus-ring-on-dark` on the container. `AppSidebar` and the dark
`ScoutLauncher` already carry it; add it to any other navy or black container. Every `focus-ring` inside it
then draws the peri ring, because the accent ring is only about 2.1:1 on navy and 2.3:1 on black, and a focus
indicator needs 3:1. A light panel inside a dark container (for example the Scout dialog opened from a
sidebar, or a white card) inherits the peri ring too; peri still meets 3:1 on white and cloud but not on
wash, so don't put focusable controls on a wash fill inside a dark container. Field's
border uses the `border-border-input` token, so the input boundary colour can change in one place. The
token is `#868a93` (3:1 or more on surface and bg), so don't put a Field on a wash fill (2.96:1).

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

`assistant`:

- `AIDraftLabel`: the label that says what Scout drafted from and who checked it, in an accent or ok tone, or peri on dark panels.
- `AINote`: anything Scout wrote, as a wash note or a navy-bordered panel, with an optional provenance footer. Renders nothing without a label.
- `SourceChip`: a source, as a link with `href` and plain text without.
- `ScoutAnswer`: an answer with its sources as chips, or "Sources: none found". `sources` is required.
- `ConfirmCard`: confirm before Scout sends, books, publishes or changes a record, in pending, confirmed and cancelled states.
- `ScoutLauncher`: the "Ask Scout" launcher, light for headers and dark for sidebars. Renders `<a>` with `href`, otherwise a button that opens the Scout dialog. `compact` shows only the S mark below `sm`, keeping the 44px target and the name.
- `ScoutDialog`: Scout's panel as a native modal `<dialog>`: full screen on phones, a right-hand drawer from `md`. Closes on the Close button, Esc and a click outside; focus returns to `returnFocusRef` if given, otherwise to the element that had focus when it opened. Safari does not focus a clicked button, so pass the launcher. UI only: the default body says Scout is unavailable.
- `AskScout`: a `ScoutLauncher` wired to a `ScoutDialog`, passing the launcher as `returnFocusRef` so focus comes back to it in every browser. The app shells use this.

`states`:

- `EmptyState`: a title, one sentence and one or two actions, for a list or page with nothing in it yet.
- `ErrorState`: what went wrong and the next step, in default, emphasis (navy border) and warn tones, with an optional alert role.
- `Skeleton`: grey placeholders for a list or profile that is loading, announced as "Loading {label}".
- `ScoutWorking`: Scout's steps (done, in progress, next) with a Stop button.
- `DraftingStatus`: the message shown while Scout drafts, with a progress bar only when given a real value.
- `ScoutUnavailable`: Scout can't be reached; says so, says the rest of the page works, and offers a retry.
- `Notice`: a visibility notice in warn or info, with an optional action under it.

`layout`:

- `Table`: a captioned table in a focusable, named scroll area, so wide tables scroll inside it and the page never scrolls sideways. Loading and empty states.
- `PageHeader`: the page's h1 with an optional label, description, meta and actions, in `page` and `bar` sizes.

`shells`:

- `SkipLink`: "Skip to content", hidden until focused.
- `AppTopHeader`: the client top header. Below `lg` the nav and secondary actions move behind a Menu button.
- `AppSidebar`: the developer (navy) and Nx Ops (black) sidebars, a sticky column from `lg` and a top bar with a Menu button below it. Every focusable inside gets the peri focus ring.
