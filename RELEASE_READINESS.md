# Release Readiness — OpenScrape 0.1.0

Audit date: 2026-12-20. Scope: PR stack #38 → #39 → #56, security
settings, npm package readiness, community program, adoption plan.
**Details:** `PR_DEPENDENCY_REVIEW.md` (stack/CI/overlaps),
`SECURITY_CONFIGURATION_GUIDE.md` (exact settings steps),
`PACKAGE_PUBLISHING_CHECKLIST.md` (dry-run results + blockers),
`COMMUNITY_ROADMAP.md` (milestones), `ANTHROPIC_READINESS_TRACKER.md`
(living metrics).

## Executive summary

- **Code:** ready pending maintainer review. 266 tests green locally;
  #38 CI fully green; #39/#56 inherit the stack (no CI until retargeted).
- **Stack:** clean linear chain, zero drift on `main`, 5 overlapping
  files total (all already reconciled in-stack), #56 docs-only with
  zero overlap.
- **Security settings:** secret scanning + push protection already on;
  CodeQL workflow absent, Dependabot security updates off, private
  vulnerability reporting off, Discussions off, no branch protection.
  Exact click-by-click enablement in `SECURITY_CONFIGURATION_GUIDE.md`
  (maintainer-only; nothing changed by agents).
- **Packaging:** scoped npm names all available; dry-run packs clean;
  **two pre-publish blockers** (mcp-server `bin` stripped by npm on
  publish — fix manifest; no READMEs in tarballs — add to `files`).
  Publishing itself = maintainer account steps (see checklist).
- **Community:** 16 scoped issues (#40–#55) live and unassigned;
  #40 needs retitling at merge time (fix already landed).

## Local verification (this branch `docs/release-readiness`, 2026-12-20)

| Gate | Result |
|---|---|
| `pnpm typecheck` | clean |
| `pnpm lint` | 2 pre-existing warnings (unchanged) |
| `pnpm test` | 266 passed, 3 skipped (40 files) — docs-only diff |
| `pnpm build` | success (pack dry-run exercised) |
| `pnpm smoke` | 9/9 (prior gate, unchanged code) |
| `pnpm eval:extraction` | 34/34 (prior gate, unchanged code) |
| `pnpm pack` ×12 + `npm publish --dry-run` (mcp-server, sdk) | packs OK; **bin bug + missing READMEs found** (checklist) |
| Python build | not run — `build`/`setuptools` absent locally; CI path documented |

## Go / no-go for `v0.1.0`

**Go**, after: (1) #38→#39→#56 merge sequence with CI green at each
retarget, (2) packaging blockers 1–2 fixed + dry-run re-verified,
(3) maintainer npm org/token ready. PyPI naming is the only external
decision outstanding and does not block the npm release.

## What this release is not

Not an Anthropic-eligibility claim (0/6 thresholds met — see
eligibility report), not a hosted-service launch (`openscrape.dev`
remains unregistered; tunnel/origin ready), and not a 1.0 API freeze.
