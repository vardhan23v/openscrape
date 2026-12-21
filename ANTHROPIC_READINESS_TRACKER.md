# Anthropic Readiness Tracker — OpenScrape

Living tracker. **Update only with verified data** (live API/registry
queries, dated). Baseline measured 2026-12-20.

| Metric | Baseline (2026-12-20) | Target | Current | Evidence |
| --- | ---: | ---: | ---: | --- |
| Dependent repositories | 0 | 500 | 0 | GitHub dependents graph — empty until packages publish |
| Dependent packages | 0 | 100 | 0 | npm/PyPI reverse-deps — unpublished |
| Monthly downloads | 0 | 200,000 | 0 | npm registry: `@openscrape/*` 404 |
| External merged PRs (12 mo) | 0 | 100 | 1 | `gh pr list` author filter (maintainer+Dependabot excluded) |
| External contributors (12 mo) | 0 new | 20 | 1 (`sapeya-dev` via merged PR #58; contributors API now lists maintainer + Dependabot + sapeya-dev) | contributors API (2026-12-21) |
| OpenSSF criticality | unmeasured — inputs absent | 0.4 | unmeasured | ossf/criticality_score inputs (not queried) |

## Completed improvements

- [x] 2026-12-20: Full audit (`OPEN_SOURCE_AUDIT.md`), eligibility
      assessment (`ANTHROPIC_ELIGIBILITY_REPORT.md`), this tracker.
- [x] 2026-12-20: Pre-merge audit fixes landed on Phase 1/2 branches
      (table-span OOM clamp + nested-table rows, PDF page-0 guard,
      entity numeric/null guards, Document deserialization
      validation, opt-in derivation, CANCELLED taxonomy) — PRs #38/#39
      pending maintainer merge.
- [x] 2026-12-20: Governance files added (`GOVERNANCE.md`,
      `SUPPORT.md`); contributor program issues created (see below).
- [x] 2026-12-20: Application evidence package drafted under
      `application/` (honest: criteria unmet).

## Open pull requests (at last update: 2026-12-21)

- None in this repo. Merged: #58, #38, replacement Phase 2 PR #59 (former stacked #39 closed by base merge), #61 (former #56), #62 (former #57), #60 (security/packaging).
- openai/plugins#485 still open externally (plugin submission, maintainer review pending there).

## Security findings

- 2026-12-21 pre-merge audit: 1 critical (`colspan`/`rowspan` OOM —
  fixed), 6 high (fixed: PDF 0, deserialize validation, opt-in
  derivation, nested rows, null-remote; provider stub honesty noted
  in `docs/providers.md` follow-ups).

## Adoption milestones

- None yet (pre-distribution). First milestones to record:
  1. `v0.1.0` tagged + packages published
  2. First external contributor PR merged
  3. First downstream dependent repository

## Outstanding blockers

1. **Distribution**: npm publish requires maintainer npm account/token
   (scoped `@openscrape` org); PyPI `openscrape` returned 404 on 2026-12-21 — re-verify availability at registration.
2. **Domain registration**: `openscrape.dev` is unregistered at the
   registry (RDAP "not found") — hosted MCP endpoint activates after
   registration + Cloudflare delegation (tunnel/origin ready).
3. **Release decision**: tag `v0.1.0` only after maintainer review of
   merged `main`; publishing remains maintainer-account-gated.
4. **Repo settings** (maintainer-only, one visit): CodeQL workflow is
   now merged (verify first run), enable Dependabot security updates
   + alerts, secret-scanning generic/validity checks, private
   vulnerability reporting, Discussions, and solo-safe branch
   protection on `main` (approvals=0 while solo-maintained).
