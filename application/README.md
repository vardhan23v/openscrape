# Anthropic Claude for Open Source — Application Evidence

**Project:** OpenScrape — https://github.com/vardhan23v/openscrape
**Maintainer:** vardhan23v (sole maintainer at time of writing)
**Evidence date:** 2026-12-20

> **Honesty notice:** OpenScrape does **not yet meet** Anthropic's
> published adoption thresholds (dependents, downloads, external
> contributors). This folder documents verified facts and the plan to
> reach eligibility legitimately. Nothing below is embellished;
> every number cites its source and was measured on the date above.

## Contents

- `PROJECT_IMPACT.md` — what the project does and who uses it today
- `TECHNICAL_OVERVIEW.md` — architecture, capabilities, quality gates
- `CONTRIBUTION_HISTORY.md` — development history (29 merged PRs,
  maintainers + Dependabot disclosed)
- `ADOPTION_METRICS.md` — measured (near-zero) adoption + distribution
  blockers and plan
- `SECURITY_MATURITY.md` — SSRF/security posture + audit history
- `ANTHROPIC_APPLICATION.md` — why Claude Ultra, what it accelerates
- `EVIDENCE_LINKS.md` — every claim → source URL/command

## One-paragraph summary

OpenScrape is a free, local-first, stateless MCP-native web scraping
engine (HTTP-first with Playwright fallback) exposing 14 deterministic
tools to AI agents and developers across MCP, REST, CLI, TypeScript and
Python. It is 18 days old, single-maintainer, pre-distribution — with
unusually strong engineering hygiene for its age (266-test local suite on the Phase 2 stack pre-review-fixes,
SSRF/security harnesses, reproducible benchmarks, pre-merge audit
process) and a concrete, legitimate path to ecosystem adoption.

## How to verify anything in this folder

Every metric names its endpoint/command. Re-run them; if a number
here disagrees with the live source, the live source wins — update
`../ANTHROPIC_READINESS_TRACKER.md` accordingly.
