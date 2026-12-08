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
- Don't add plain `:root` rules in Section B: they are always emitted and would change
  the marketing CSS.
- `pnpm run test` checks that the original tokens are unchanged, that both apps import the
  package without redefining tokens, and that the Exchange additions match.
