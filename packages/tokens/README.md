# @nxgp/tokens

The shared Tailwind v4 theme for `apps/web` and `apps/exchange`. CSS only, no build step.

```css
@import 'tailwindcss';
@import '@nxgp/tokens/theme.css';
```

- Section A of `theme.css` holds the marketing site's tokens. Never rename one; add an alias.
- Section B holds the Exchange additions (spec §17, screen 22 UI kit). Names use the
  `status-`, `app-` and `sp-` prefixes so they cannot collide with Tailwind defaults or
  the marketing scale.
- Focus: `focus-ring` draws the accent ring. On a navy or black surface add `focus-ring-on-dark` to the
  container and every `focus-ring` inside takes `--focus-ring-color-on-dark` (peri) instead.
- `--color-border-input` is the colour of input boundaries (Field), so it can change in one place.
  It is cool grey `#868a93`: 3:1 or more on `surface` and `bg`, under 3:1 on `wash`.
- Don't add plain `:root` rules in Section B: they are always emitted and would change
  the marketing CSS.
- `pnpm run test` checks that the original tokens are unchanged, that both apps import the
  package without redefining tokens, and that the Exchange additions match.
