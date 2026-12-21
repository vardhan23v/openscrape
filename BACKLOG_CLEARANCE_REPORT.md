# Backlog Clearance Report

Date: 2026-12-21

This report records only merges and checks that actually completed. It does not treat planned retargets, local-only runs, or Vercel authorization failures as code-CI evidence.

## Executive summary

- Total PRs reviewed in this clearance pass: **6** (#38, #39/#59, #56/#61, #57/#62, #58, security/packaging #60).
- Total PRs merged: **6 pull requests** (#38, #59 replacing closed stacked #39, #61 replacing closed stacked #56, #62 replacing closed stacked #57, #58, #60).
- Total PRs blocked at report time: **0 in the reviewed stack**. Four new Dependabot PRs (#63–#66) appeared after the stack merged and were not part of this clearance decision.
- Issues reviewed: **#40–#55 (16)**.
- Issues closed during clearance: **#48 already closed by merged PR #58**; no additional issue was closed by this report.
- Issues remaining open from #40–#55: **15** (#41–#47 and #49–#55, plus #40 retained for aggregate table-expansion work).

## PR review table

| PR | Reviewer | Findings | CI | Merge status |
|---|---|---|---|---|
| #38 Phase 1 | Agent 1 + orchestrator probes | Critical cache-key issue and high/medium entity, PDF, table, and MCP issues identified; fixes applied on the PR branch before merge | Full CI passed at head `4dfb975` (run `50733196009`) | **Merged**, merge commit `4946bf6` |
| #39 original stacked Phase 2 | Agent 2 | Provider/Document contract issues identified; original stacked PR was closed by GitHub when its base merged | No full CI on stacked base | **Closed by base merge; superseded by #59** |
| #59 replacement Phase 2 | Agent 2 + orchestrator | Capability ordering/shape, storage identity, registry insertion order, honest providers, Document validation, batch handling, and config validation fixed | Full CI passed at head `7c97447` (run `50733870851`) | **Merged**, merge commit `89236e7` |
| #56 original Anthropic docs | Agent 3 | Evidence refresh required; stale PyPI, Discussions, test-count, and contributor statements corrected | No full CI on stacked base | **Closed/superseded by #61** |
| #61 replacement Anthropic docs | Agent 3 + orchestrator | Docs-only diff verified against live GitHub/registry state at merge review | Full CI passed at head `f6e79b6` (run `50734646522`) | **Merged**, merge commit `266769c` |
| #57 original release docs | Agent 4 | Merge-sequence omission, solo-maintainer protection deadlock, publish-path/toolchain errors corrected | No full CI on stacked base | **Closed/superseded by #62** |
| #62 replacement release docs | Agent 4 + orchestrator | Corrected sequence now includes #62 itself; publishing instructions distinguish pnpm authoritative path from npm dry-run behavior | Full CI passed at head `5d5977a` (run `50744482559`) | **Merged**, merge commit `4706f7c` |
| #58 oversized JSON-LD securityby `sapeya-dev` | Agent 5 | Base vulnerability confirmed (`1001` entries for the authored fixture); PR bounds entries/depth and breaks expansion loops. Medium residual: retained-byte budget and stronger dedupe/depth assertions remain follow-ups | Full executable CI passed at head `14719e9` (run `50667004107`); Vercel authorization failure is unrelated | **Merged by rebase**, commits `b092da3`, `ed92c75`; author preserved |
| #60 security/packaging | Orchestrator verification | CodeQL workflow, pip Dependabot, gap analysis, package READMEs, and normalized bins for both executables | Full CI and CodeQL passed at head `afe3b80` (runs `50744612954`, `50744613060`) | **Merged**, merge commit `325081e` |

## Issue cleanup table

| Issue | Status | Related PR | Action taken |
|---|---|---|---|
| #40 Table span attributes can exhaust memory | Open | #38 partially covers it | **Retain open.** Per-cell clamps and existing-row bounds landed, but aggregate expanded-cell accounting still needs implementation/test strengthening before closure. |
| #41 Python SDK entity/pdfPages contract coverage | Open | #38/#39 semantics now on main | Keep open as a test/contract task; retitle or scope to payload tests when claimed. |
| #42 TypeScript SDK pdfPages + entity types | Open | #38/#39 | Narrow to tests/payload coverage; core types already flow through shared exports. |
| #43 Real-world-shaped extraction fixtures | Open | Existing eval + #38 cases | Keep open, narrowed to one combined entity-mode fixture with `@graph`, duplicates, and missing optionals. |
| #44 Claude Code + Cursor quickstart | Open | Docs verification | Keep open; execute clients or mark unverified explicitly. |
| #45 Screenshot scroll diagnostics | Open | Browser diagnostics exist | Keep open; thread scroll options/diagnostics through screenshot tool. |
| #46 Crawler external links one-hop | Open | Parity gap | Keep open; split core crawler semantics from transport surfaces before implementation. |
| #47 PDF per-page text output | Open | #38 selected pages | Keep open; add additive per-page output. |
| #48 Oversized JSON-LD security test | **Closed** | #58 | Closed by merged PR #58. Residual byte-budget and fixture-strengthening items are follow-ups, not reasons to reopen the completed acceptance criteria. |
| #49 Windows MCP docs | Open | Docs | Keep open; mark runtime verification honestly. |
| #50 LangChain example verification | Open | Framework examples | Keep open as a small verification task. |
| #51 Entity extraction benchmark | Open | #38 | Keep open; add measured scenario only with a real run. |
| #52 Search domain filters | Open | Search providers | Keep open; decide fallback semantics in tests. |
| #53 README entity example | Open | #38 | Keep open; add verified fixture output. |
| #54 CLI links parity | Open | CLI/docs drift identified | Keep open; fix `--external` documentation and add CLI links test. |
| #55 CodeQL workflow | Open | #60 merged workflow; settings remain maintainer-gated | Keep open or retitle to remaining settings verification. The workflow itself merged in #60; secret-scanning extras, Dependabot security updates/alerts, PVR, Discussions, and branch protection still require maintainer settings actions. |

## Verification

### Final local verification on current `main` lineage

- `pnpm typecheck`: **pass**.
- `pnpm lint`: **pass with two pre-existing warnings** in `apps/web/public/site.js` and `scripts/inject-seo.mjs`.
- `pnpm test`: **277 passed, 3 skipped, 1 failed** in the final long local run. The captured tail did not identify the failing test, so this report does not claim a fully green local suite. By contrast, merged-head CI for #38, #59, #61, #62, #58, and #60 passed its executable jobs.
- `pnpm build`: **pass**.
- Smoke (`node scripts/smoke.mjs`; there is no `test:smoke` script): **9/9 passed**.
- `pnpm eval:extraction`: **34/34 passed**; 0 missing expected fields, 0 duplicates, 0 invalid URLs.
- Python SDK tests: **9 passed**.
- Package dry-run/tarball inspection on the security/packaging branch: all 12 tarballs contained README and LICENSE, no `workspace:*` leaks, and both executable bins retained normalized `dist/index.js` paths. Nothing was published.

### Main-branch CI

The latest `main` CI run at merge head `325081e` completed successfully (`50745171878`), alongside successful CodeQL and Dependabot jobs. This is the authoritative post-merge health signal available here; Vercel authorization failures on fork PRs were not treated as code failures.

### Performance

No new benchmark was fabricated for this clearance. Prior fixture-local baselines remain the reference in `docs/performance.md`; no performance regression claim is made from the one failed local test run.

## Remaining work

### Blockers

- Identify and fix the single failing local test from the final 277-pass run, then rerun the full suite to a clean local result.
- Finish #40 aggregate expanded-cell budgeting and strengthen hostile-span assertions.
- Add a structured-data retained-byte budget follow-up for the residual identified in PR #58 review.
- Maintainer-only GitHub settings: verify CodeQL first run on `main`, enable Dependabot alerts + security updates, secret-scanning generic/validity checks, private vulnerability reporting, Discussions, and solo-safe branch protection (approvals = 0 while solo-maintained; require the existing CI contexts).
- Maintainer-only release actions: create/verify the `@openscrape` npm organization, configure credentials/trusted publishing, decide and verify the PyPI `openscrape` name at registration time, then tag/publish only under separate approval. No credentials were handled here.

### Next recommended engineering tasks

1. Reproduce the one local test failure with focused output and fix it.
2. Complete #40 aggregate table-grid budget and tests.
3. Add structured-data byte budget and strengthen #58 fixture ordering/assertions.
4. Implement #47 per-page PDF output and #42/#41 SDK contract tests.
5. Split #46 into core-crawler and transport-surface tasks.
6. Review Dependabot PRs #63–#66 independently; do not batch-merge them as part of this clearance.

## Merge commits

- #58: rebase commits `b092da3`, `ed92c75` (author `sapeya-dev` preserved).
- #38: merge commit `4946bf6`.
- #59 (replacement for stacked #39): merge commit `89236e7`.
- #61 (replacement for stacked #56): merge commit `266769c`.
- #62 (replacement for stacked #57): merge commit `4706f7c`.
- #60 security/packaging: merge commit `325081e`.

No package was published and no deployment or repository setting was changed by this clearance report.
