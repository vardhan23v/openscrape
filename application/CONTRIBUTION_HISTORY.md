# Contribution History

Measured 2026-12-20 via `gh pr list --state all` and the contributors API.

## Totals (honest breakdown)

| Metric | Count |
| --- | ---: |
| Merged PRs (all time) | 31 at 2026-12-21 refresh |
| — by maintainer (`vardhan23v`) | 27 |
| — by Dependabot (`dependabot[bot]`) | 3 (#11/#34/#35) |
| — by external humans | **1** (`sapeya-dev`, #58, merged 2026-12-21) |
| Human contributors (commits API) | **2 humans + Dependabot bot** at 2026-12-21 refresh (`vardhan23v`, `sapeya-dev`) |
| Commits on `main` lineage | 93 at the 2026-12-20 baseline; lineage has since grown through the PR #38/#59/#58 merges |

## What the 29 PRs were

Website redesigns and hardening, browser-automation milestone,
universal integration (REST/SDK/CLI parity), lightweight cache,
remote gateway, reliability fixes (cancellation-aware queues),
extraction quality, MCP tool expansion (13→14 tools), YouTube
adapter, dependency bumps. Two substantial PRs are currently open
(Phase 1 #38, Phase 2 #39) including pre-merge-audit fixes
(table-span OOM clamp et al.).

## Interpretation

The history demonstrates sustained, test-backed development velocity
by a single maintainer — which is precisely why external contribution
is the binding constraint for program eligibility, and why this
application emphasizes the contributor program (issues, templates,
fast review commitments) over raw commit counts. Dependabot PRs are
disclosed above and never counted toward the external-PR criterion.
