# Application Statement — Claude for Open Source

## The ask

Six months of Claude Ultra for OpenScrape's maintainer, in support of
building the project's distribution and community from engineering-
strong foundations to independently verifiable adoption.

## Why this project, why now

OpenScrape is 18 days old with production-grade hygiene unusual for
its age: 266 local passing tests on the Phase 2 stack before review fixes, SSRF/security harnesses, reproducible
benchmarks, an honest parity matrix against Firecrawl, and a
pre-merge audit culture that caught (and fixed) a remote
denial-of-service before merge. What it lacks is not quality — it is
distribution and contributors. Both are maintainer-time-bound:
publishing pipeline activation, downstream integration outreach,
tutorial writing, and fast, careful review of first-time contributors.

Claude (the model family this program provides) is also a primary
integration surface: OpenScrape's MCP server is designed for Claude
Code/Desktop first (stdio configs, SKILL.md, prompt guidance). Using
Claude Ultra for development — issue triage drafts, extraction-quality
work, documentation — directly dogfoods and improves that surface.

## What it will accelerate (concrete)

1. **Distribution**: activate npm/PyPI publishing, MCP directory
   listings, framework example PRs upstream.
2. **Community**: maintainer responsiveness to first-time contributors
   (target: first-response < 48h), 15+ scoped onboarding issues
   (created 2026-12-20).
3. **Quality**: extraction eval expansion (real-world fixture corpus),
   cross-platform CI, OpenSSF Scorecard improvements.
4. **Docs**: tutorials for Claude Code, Cursor, Windsurf, Cline,
   OpenCode, ChatGPT integrations — each marked verified/unverified
   honestly.

## Eligibility, honestly

Per `../ANTHROPIC_ELIGIBILITY_REPORT.md` (2026-12-20): dependent
repos 0/500, dependent packages 0/100, monthly downloads 0/200k,
external merged PRs 0/100, external contributors 0/20 new, OpenSSF
criticality unmeasured (inputs absent). **We do not claim eligibility today.** We claim
a credible, measurable path and invite re-assessment as the tracker
(`../ANTHROPIC_READINESS_TRACKER.md`) updates with verified numbers.
