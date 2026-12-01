# nxgp.io monorepo

- `apps/web` — the nxgp.io marketing site (Vite, React 19, Tailwind v4, prerendered). See its README.
- `apps/exchange` — Nx Exchange (Next.js, served at nxgp.io/exchange).
- `packages/tokens` — `@nxgp/tokens`, the shared Tailwind v4 theme. Both apps use it.
- `packages/ui` — `@nxgp/ui`, shared components with Storybook.

## Working on Nx Exchange

Before any Exchange task, read `docs/exchange/EXCHANGE.md`. It records the decisions,
tokens, components and rules, and it wins over the spec where they differ. The spec is
`docs/exchange/spec-v0.4.html`. Screen references are in `docs/exchange/design/screens/`
(index in `docs/exchange/design/README.md`).

`docs/exchange/` is gitignored on purpose: this repo is public and those files are internal.
If the folder is missing, stop and ask for it rather than guessing.

Rules:
- Use token classes only; no hex values in components.
- A person makes every adverse decision about a person. AI drafts and suggests only.
- Never commit secrets. Never reuse the marketing site's Supabase project for the Exchange.
- This repo is public. Never copy business details from `docs/exchange/` (fees, take rates,
  margins, pricing, revenue model, risks, launch targets, competitor notes) into committed
  code, comments, docs, commit messages or PR descriptions. Reference a spec section number instead.
- Never remove `docs/exchange/` from `.gitignore` or force-add files from it.
- Don't change the marketing site's look or copy unless the task says so.
- Run lint, typecheck and tests before saying a task is done.

## Review protocol (every task)

Prav reviews all work before it is committed, and so does a separate agent.
1. When a task is done and its checks pass, start a review subagent with fresh context. Give it
   the task's requirements, this file, docs/exchange/EXCHANGE.md and the full diff. It checks
   each requirement with evidence, looks for skipped or faked work, leaked internal details,
   secrets and out-of-scope changes, and reports pass or fail per item.
2. Fix what it finds and run it again until it passes. If you disagree with a finding, leave it
   open and say why.
3. Stop and give Prav a file-by-file summary, the check results, the reviewer's report and any
   judgement calls you made. Do not commit, push or open a PR until he approves.
