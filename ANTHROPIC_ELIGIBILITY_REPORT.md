# Anthropic Claude for Open Source — Eligibility Assessment

OpenScrape (github.com/vardhan23v/openscrape), assessed 2026-12-20.
Authoritative sources were queried live; gaps are stated plainly.
**OpenScrape does not currently meet any of the six published
thresholds.** This report exists to measure honestly and plan
legitimately — not to inflate numbers.

Program reference: Claude for Open Source (six months of Claude Ultra
for qualifying maintainers/projects), per Anthropic's published
criteria as given in the mission brief.

## Criterion-by-criterion

### 1. Dependent repositories — target 500+
- **Authoritative source:** GitHub contributor graph "Dependencies"
  (`/network/dependents`), which counts repos whose manifests resolve
  OpenScrape packages.
- **Current:** **0** (nothing is published to npm/PyPI, so nothing can
  depend on it; GitHub search for `openscrape` returns 43 hits (42 unrelated + this repo — verified by name).
- **Gap:** 500. **Blocker: distribution** (Phase 3 of the mission).
- **Legitimate path:** publish `@openscrape/mcp-server` + SDKs →
  integrations land in other repos' manifests → dependents accrue.
  Stars/forks are explicitly *not* counted here.

### 2. Dependent packages — target 100+
- **Source:** npm/PyPI reverse-dependency graphs.
- **Current:** **0** (unpublished).
- **Gap:** 100. Same blocker/path as #1.

### 3. Monthly downloads — target 200,000+
- **Source:** npm registry `/-/package/<pkg>/last-month` (after
  publishing; bot/CI traffic included by npm, noted honestly).
- **Current:** **0** (unpublished).
- **Gap:** 200,000/month. Requires real adoption (docs, MCP directory
  listings, tutorials) over multiple release cycles.

### 4. External merged PRs (12 months) — target 100+
- **Source:** `gh pr list --state all --json author,mergedAt` filtered
  to non-maintainer, non-Dependabot authors.
- **Current:** **1 external** (`sapeya-dev`, PR #58 merged 2026-12-21).
  Maintainer's own PRs and Dependabot are excluded per the brief.
- **Gap:** 99. Path: contributor program (issues, labels, fast
  reviews). Realistically a multi-quarter effort.

### 5. External contributors (12 months) — target 20+
- **Source:** `GET /repos/:owner/:repo/contributors` minus bots.
- **Current:** **1 new external contributor** (`sapeya-dev`, PR #58);
  contributors API also lists the maintainer and Dependabot bot.
- **Gap:** 19 new people with merged contributions.

### 6. OpenSSF Criticality Score — target 0.4+
- **Source:** OpenSSF Criticality Score project
  (`criticality_score` API / `ossf/criticality_score` tooling), which
  derives the score from dependents, contributors, commits, etc. —
  **inputs that are all currently near-zero by construction**
  (unpublished, single contributor, 18-day-old repo).
- **Current:** effectively **< 0.1** (not formally queried — the input
  signals are absent; querying a score for an unpublished repo is
  meaningless). Note: Criticality ≠ Scorecard; Scorecard measures
  practices, Criticality measures importance/adoption.
- **Gap:** the full 0.4. Only real adoption moves it.

## Summary table

| Criterion | Target | Current (2026-12-20) | % | Evidence |
| --- | ---: | ---: | ---: | --- |
| Dependent repositories | 500 | 0 | 0% | GitHub dependents graph (empty — unpublished) |
| Dependent packages | 100 | 0 | 0% | npm/PyPI reverse deps |
| Monthly downloads | 200,000 | 0 | 0% | npm registry (404 — unpublished) |
| External merged PRs / 12 mo | 100 | 1 | 1% | `gh pr list` author filter (updated 2026-12-21 after #58) |
| External contributors / 12 mo | 20 | 1 new | 5% | contributors API (updated 2026-12-21 after #58) |
| OpenSSF criticality | 0.4 | unmeasured — inputs absent | — | ossf/criticality_score inputs (not queried) |

## Honest timeline assessment

All six criteria are downstream of **distribution + community**, not
code quality. The project is 18 days old with strong engineering
hygiene (CI, security suites, deterministic extraction, benchmarks)
but zero distribution. A credible path:

1. **Quarter 1:** merge Phase 1/2, cut `v0.1.0`, publish npm/PyPI,
   MCP directory listings, first external contributors land via
   onboarding issues.
2. **Quarters 2–3:** downstream integrations (agent frameworks, RAG
   tools), tutorials, conference/community presence; downloads and
   dependents begin compounding.
3. **Quarter 4:** re-assess; 20 contributors / 100 external PRs is
   ambitious but conceivable with sustained maintainer responsiveness;
   200k downloads and 0.4 criticality are longer-horizon and depend
   on ecosystem pickup, not effort alone.

Anyone claiming eligibility sooner would be fabricating. This tracker
(`ANTHROPIC_READINESS_TRACKER.md`) will be updated only with verified
numbers as they change.
