# PR Dependency Review — #38 → #39 → #56

Audit date: 2026-12-20. Method: `gh pr view`, `gh api .../pulls/N/files`,
`git merge-base --is-ancestor`, `gh pr checks`. **Nothing was merged,
rebased, retargeted, or approved during this audit.**

## Verified chain

| PR | Head → Base | State | Mergeable | Files | CI |
|---|---|---|---|---|---|
| #38 | `feat/phase-1-core-intelligence` → `main` | OPEN | MERGEABLE / CLEAN | 15 (+1469/−13) | **All pass** (Docker, Node 22 Ubuntu+macOS, packed install, PG+Redis, Vercel) |
| #39 | `feat/phase-2-provider-document-architecture` → `feat/phase-1-core-intelligence` | OPEN | MERGEABLE / CLEAN | 17 (+1296/−87) | Vercel only (stacked PRs against non-`main` bases run no `main`-scoped CI — expected) |
| #56 | `feat/anthropic-readiness` → `feat/phase-2-provider-document-architecture` | OPEN | MERGEABLE / CLEAN | 13 (+584/−0) | Vercel only (same reason) |

- Reviews: **0** on all three. Comments: 2 each (CI/Vercel bots). No human review yet — maintainer review is the gating step, not CI.
- `#38` merge-base is exactly current `origin/main` (`5af85c6`): **zero drift**, no rebase needed before merge.
- Ancestry verified: `ba57831` (Phase 1 audit fixes) is contained in all three heads; `49c8d4a` (Phase 2 audit fixes) is contained in #39 and #56 heads only — correct for the stack.

## Commit inventory

- **#38 (8 commits):** entities → table/code → PDF → MCP entity mode → tests → docs → lint chore → audit fixes (`ba57831`).
- **#39 (5 commits):** core registry/Document/orchestrator → contracts → docs → capabilities wire-boundary fix → audit fixes (`49c8d4a`).
- **#56 (1 commit):** Anthropic docs/governance/evidence (`af05d39`).

## Overlaps (expected, stacked — not conflicts)

Files touched by more than one PR in the stack:

| File | In #38 | In #39 | In #56 |
|---|:---:|:---:|:---:|
| `README.md` | ✓ | ✓ | — |
| `ROADMAP.md` | ✓ | ✓ | — |
| `packages/extractor/src/entities.ts` | ✓ (new) | ✓ (type move to shared) | — |
| `packages/extractor/src/index.ts` | ✓ | ✓ | — |
| `packages/shared/src/types.ts` | ✓ | ✓ | — |

#56 has **zero file overlap** with #38/#39 (docs-only, new files). All
three report `MERGEABLE / CLEAN` today, so the overlaps are already
rebased-clean in the stack. The only real conflict risk is human:
don't edit those five files on `main` between merges.

## Regressions / risks identified

1. **No CI on #39/#56 until retargeted.** Their green status is
   inherited is **false**: #39 adds +1296/−87 of new code whose only
   live check so far is Vercel. Treat #39/#56/#57 as CI-untested until
   retargeted; full CI must pass before each merge (steps 5/8/10).
2. **#39 moves entity types** (`packages/extractor/src/entities.ts`
   → `packages/shared/src/types.ts` with re-exports). Verified
   typecheck-clean locally; importers (`apps/mcp-server`, core
   normalizer) compile. Low risk, but it's the one structural change
   in the stack — review it specifically.
3. **`delete_branch_on_merge=false`** on the repo: merged head branches
   won't auto-delete; clean up manually after each merge (checklist).
4. **Vercel** runs on all three PRs (preview deployments) — passes, but
   previews of unmerged stacked branches can confuse reviewers; ignore
   Vercel status for #39/#56 until retargeted.

## Safe merge & retargeting checklist

Do in exact order. Stop at the first failure; do not force-push
without re-running CI.

1. **Maintainer reviews #38** (focus: `packages/extractor/src/entities.ts`,
   `packages/scraper/src/html.ts` span clamp, `packages/scraper/src/pdf.ts`).
2. **Merge #38 → main** (merge commit, matching repo history).
3. Verify `main` CI green (Actions run on the merge commit).
4. **Retarget #39**: `gh pr edit 39 --base main`. Resolve any conflicts
   only in README/ROADMAP/types (the known overlap set); do not
   force-push unless necessary, and if you do, re-run local gates first.
5. Wait for #39 CI (full matrix now runs). Review (focus:
   `packages/core/src/engine.ts` capabilities projection,
   `document.normalizer.ts` deserialize validation).
6. **Merge #39 → main**; verify `main` CI green.
7. **Retarget #56**: `gh pr edit 56 --base main`. No overlaps expected.
8. Wait for #56 CI (full `ci.yml` matrix once retargeted to `main`). Review spot-check.
9. **Merge #56 → main**; verify `main` CI green.
10. **Retarget #57** (`docs/release-readiness`): `gh pr edit 57 --base main`.
    Wait for the full CI matrix (not just Vercel), review spot-check, then
    **merge #57 → main**; verify `main` CI green.
11. **Cleanup**: delete merged head branches
    (`feat/phase-1-core-intelligence`,
    `feat/phase-2-provider-document-architecture`,
    `feat/anthropic-readiness`, plus local `docs/release-readiness`
    once its PR merges), `git fetch --prune`.
12. Update `ANTHROPIC_READINESS_TRACKER.md` on `main` (PRs merged,
    dates) — one small follow-up commit.
13. Only then: tag `v0.1.0` and follow `PACKAGE_PUBLISHING_CHECKLIST.md`
    (separate approval; nothing publishes from this checklist alone).

**Do not** merge #39 or #56 directly into their stack bases and then
try to fast-forward — retarget-then-merge keeps one reviewable diff
per PR against `main`.
