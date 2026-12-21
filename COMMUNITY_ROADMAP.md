# Community Roadmap — adoption plan (no fabricated metrics)

Baseline 2026-12-20: 9 stars, 1 fork (sapeya-dev), 1 contributor, 0 dependents,
0 downloads (unpublished). Everything below is a *plan with measurable
milestones*, not results. Update
[`ANTHROPIC_READINESS_TRACKER.md`](ANTHROPIC_READINESS_TRACKER.md) only
with verified numbers as they land.

## Milestone ladder (measurable, in dependency order)

| # | Milestone | Measurable signal | Depends on |
|---|---|---|---|
| M1 | `v0.1.0` released; scoped npm packages live | `npm view @openscrape/mcp-server` → 0.1.0; GitHub Release page | #38/#39/#56 merged; maintainer npm org+token |
| M2 | MCP directory listings accepted | Listing URLs live in ≥2 directories (e.g. MCP Registry once npm package exists, awesome-mcp-servers PR) | M1 |
| M3 | First external contributor merges | contributors API > 1 human; issue #40/#48 closed by external PR | Issues #40–#55 created (done) |
| M4 | Docs/tutorials drive installs | npm weekly downloads > 100 (registry API), website docs → npm referrers qualitatively | M1 + quickstart #44 |
| M5 | Downstream integrations submitted | ≥3 genuine upstream example PRs (agent/RAG frameworks) with maintainer responses recorded | M1; per-target maintainer consent norms |
| M6 | Ecosystem compounding | dependents (GitHub graph) > 0, monthly downloads trending up quarter-over-quarter | M1–M5 sustained |

## Channels (in priority order)

1. **npm distribution** — the unblocker for everything. Scoped
   `@openscrape/*` names verified available 2026-12-20.
2. **MCP directories** — official MCP Registry (needs the npm package),
   awesome-mcp-servers (check contribution rules first; lead with the
   self-hosted/stdio story), Glama-style listings where free.
3. **Integration documentation** — `docs/integrations.md` matrix stays
   honest (verified vs unverified); framework examples
   (LangChain/CrewAI/LlamaIndex/AutoGen/Google ADK) already in-repo.
4. **Downstream examples** — propose OpenScrape-as-fetch-backend in
   framework docs/examples via normal PR etiquette; never spam.
5. **Community posts** — Show HN / Reddit / dev.to **only with
   maintainer approval and when there's a real release to announce**
   (v0.1.0 + npm availability is that moment). No launch-spam before.

## Issue program status (#40–#55, created 2026-12-20)

All 16 are open, labeled (`good first issue`/`help wanted` subsets),
unassigned, and carry Scope + Done-when + testing expectations.
Audit notes:

- **#40 (table-span OOM)** — now largely *already fixed* on the
  Phase 1 branch (span clamp landed in `ba57831`). Keep open as a
  verification/regression-test task or close-with-reference after
  #38 merges; do not duplicate the fix. → **action: relabel/retitle
  to "verify span hardening + add hostile-fixture tests" at merge time.**
- **#44/#50/#53/#55** lack explicit test commands (docs/config
  issues) — acceptable; #44/#50 should still paste verification output.
- **#46 (crawler external links)** is the broadest — suggest the
  maintainer split design-discussion from implementation if claimed.
- No duplicates found; #41/#42 are the Python/TS halves of one theme
  (intentional, cross-referenced by topic).

## What success looks like (12-month honest targets)

- ≥1 external contributor merged (M3) within 2 quarters of npm launch.
- Downloads from real usage (excluding maintainer CI by inspection of
  trends, stated qualitatively) in the hundreds/week by M4.
- Anthropic thresholds (500 dependents / 200k monthly downloads / 100
  external PRs / 20 contributors / 0.4 criticality) remain
  **multi-quarter** goals — see `ANTHROPIC_ELIGIBILITY_REPORT.md`.
  This roadmap optimizes for genuine adoption, never metric gaming.
