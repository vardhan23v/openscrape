# Evidence Links

Every number in this folder traces to one of these live sources,
queried 2026-12-20. Re-run to re-verify.

| Claim | Source |
| --- | --- |
| Stars/forks/watchers/created/pushed/license/topics | `gh api repos/vardhan23v/openscrape` |
| Contributors (1 human) | `gh api repos/vardhan23v/openscrape/contributors?per_page=100` |
| Merged PR total (29) + authors | `gh pr list --state all --json author,mergedAt` |
| Commits on main lineage (93) | `git log origin/main --oneline \| wc -l` |
| npm `@openscrape/mcp-server` unpublished | `npm view @openscrape/mcp-server version` → 404 |
| npm `openscrape` (unrelated package) | `npm search openscrape` |
| PyPI `openscrape` availability | `curl https://pypi.org/pypi/openscrape/json` and `/simple/openscrape/` → 404 (2026-12-21) |
| Test suite (266 local on Phase 2 stack pre-review-fixes) | `pnpm test` (output summarized in PR #39; re-run after integration fixes) |
| Extraction eval (34/34) | `pnpm eval:extraction` |
| Benchmarks (fixture-local) | `pnpm benchmark` + `docs/performance.md` |
| CI green on main / #38 | GitHub Actions runs linked from PRs #38/#39 |
| Dependabot config | `.github/dependabot.yml` |
| Security policy + SLAs | `SECURITY.md` |
| Domain unregistered | RDAP `https://rdap.org/domain/openscrape.dev` → 404 "not found"; `dig NS openscrape.dev @1.1.1.1` empty |
| SSRF implementation | `packages/shared/src/net.ts`, `tests/security/ssrf.test.ts` |

## Primary documents

- Audit: `../OPEN_SOURCE_AUDIT.md`
- Eligibility: `../ANTHROPIC_ELIGIBILITY_REPORT.md`
- Tracker: `../ANTHROPIC_READINESS_TRACKER.md`
- Architecture: `../docs/internal/ARCHITECTURE.md`, `../docs/providers.md`
- Parity honesty: `../docs/internal/FIRECRAWL_PARITY_MATRIX.md`
