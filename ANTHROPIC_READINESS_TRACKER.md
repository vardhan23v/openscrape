# Anthropic Readiness Tracker — OpenScrape

Living tracker. **Update only with verified data** (live API/registry
queries, dated). Baseline measured 2026-12-20.

| Metric | Baseline (2026-12-20) | Target | Current | Evidence |
| --- | ---: | ---: | ---: | --- |
| Dependent repositories | 0 | 500 | 0 | GitHub dependents graph — empty until packages publish |
| Dependent packages | 0 | 100 | 0 | npm/PyPI reverse-deps — unpublished |
| Monthly downloads | 0 | 200,000 | 0 | npm registry: `@openscrape/*` 404 |
| External merged PRs (12 mo) | 0 | 100 | 1 | `gh pr list` author filter (maintainer+Dependabot excluded) |
| External contributors (12 mo) | 0 new | 20 | 1 new (`sapeya-dev`, via merged PR #58); commits-contributor API still lists maintainer only | contributors API |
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

## Open pull requests (at last update)

- #38 `feat/phase-1-core-intelligence` → main (Phase 1 + audit fixes)
- #39 `feat/phase-2-provider-document-architecture` → #38 (Phase 2 + audit fixes)
- `feat/anthropic-readiness` → #39 (this mission branch; retarget to main after #38/#39)
- `docs/release-readiness` → #56 (release-readiness docs; retarget after #56)
- openai/plugins#485 (plugin submission, maintainer review pending)
- #58 merged 2026-12-21 (`sapeya-dev` external contributor)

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
3. **Maintainer merge decisions**: #38 → #39 → this branch sequence.
4. **Repo settings** (maintainer-only, one visit): enable CodeQL,
   secret scanning, Dependabot alerts; enable Discussions; branch
   protection on `main`.
