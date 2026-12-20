# Open Source Audit — OpenScrape

Independent audit baseline, 2026-12-20. Every claim below cites a
repository path, a GitHub API endpoint queried during the audit, or a
command whose output is summarized. Numbers are point-in-time
(2026-12-20) and will change; re-run the cited endpoints to refresh.

## Repository health

| Area | Finding | Evidence |
| --- | --- | --- |
| Stars / forks / watchers | 9 / 0 / 0 | `GET /repos/vardhan23v/openscrape` |
| Created | 2026-12-02 (18 days old at audit) | same |
| Contributors (human) | 1 (`vardhan23v`); Dependabot excluded | `GET .../contributors` |
| Merged PRs (all time) | 29, of which external-human merged: **0** | `gh pr list --state all` (author/mergedAt) |
| Open issues | 0–2 fluctuating (issues were created by maintainers during development; closed: 3) | `gh issue list` |
| License | MIT | repo `license.spdx_id`, `LICENSE` |
| Topics | 20 well-chosen topics | repo metadata |
| Homepage | set (`openscrape-two.vercel.app`) | repo metadata |

## CI / tests / release

| Area | Finding | Severity | Evidence |
| --- | --- | --- | --- |
| CI | Node 22 on Ubuntu+macOS, typecheck+lint+test+build+smoke, Docker job, PG+Redis job, packed-install job; all green on `main` | — (strength) | `.github/workflows/ci.yml` |
| Test suite | 261 tests passing (Phase 2 branch), fixture-local, SSRF/security suites included | — (strength) | `pnpm test` output 2026-12-20 |
| Release workflow | Tag-triggered (`v*`) with version-match check, npm publish via `NPM_TOKEN` secret, release notes | Medium: workflow exists but **no release has ever been cut** (no tags) | `.github/workflows/release.yml`; `git tag` empty |
| Package publishing | **Neither npm nor PyPI packages are published** (`@openscrape/*` 404 on npm; `openscrape` 404 on PyPI; the npm `openscrape` name belongs to an unrelated package by `rantsroamer`) | **High** (blocks download/dependent metrics entirely) | npm/PyPI registry queries 2026-12-20 |
| Branch protection | Unknown from API token scope; recommend: require PR + CI + 1 review on `main`, no force-push | Medium | recommendation only — not verifiable via public API |

## Security

| Control | State | Evidence |
| --- | --- | --- |
| SSRF / URL validation | Strong: guarded DNS, redirect re-validation, port/host policy, browser egress proxy; regression suites incl. fuzz | `packages/shared/src/net.ts`, `tests/security/` |
| Auth | API keys (constant-time), fail-closed non-loopback bind (REST + MCP gateway branch) | `apps/api/src/server.ts`, `apps/mcp-server/src/server.ts` (gateway branch) |
| Rate limiting | In-memory per instance (documented limit) | `.env.example`, docs |
| Dependabot | **Configured**: weekly npm (grouped prod/dev), monthly actions + major-version guard | `.github/dependabot.yml` |
| Secret scanning / CodeQL | **Not configured** (no workflow; enable in repo Settings → Security) | `.github/workflows/` listing |
| `pnpm audit` | Not run in this audit (CI does not gate on it) | recommendation: add audit CI step |
| SECURITY.md | Present, private reporting via GitHub Advisories, scope + SLAs defined | `SECURITY.md` |
| Pre-merge audit (2026-12-21) | 1 critical (table-span OOM), 6 high, 6 medium — critical+high fixed on Phase 1/2 branches before this audit's branch point | see PR #38/#39 commit history |

## Governance

| File | State |
| --- | --- |
| `CONTRIBUTING.md` | ✅ thorough (setup, layout, coding rules, PR checklist, commit conventions) |
| `CODE_OF_CONDUCT.md` | ✅ present |
| `SECURITY.md` | ✅ present |
| `GOVERNANCE.md` | ❌ missing — **added by this mission branch** |
| `SUPPORT.md` | ❌ missing — **added by this mission branch** |
| Issue templates | ✅ bug + feature YAML templates, contact links |
| PR template | ✅ present |
| Labels | `good first issue` + `help wanted` exist (GitHub defaults), unused so far |
| Discussions | Disabled (`has_discussions: false`) — recommend enabling |

## Documentation

README (321 lines, badges, tool table, quickstarts), `docs/` (mcp, api,
extraction, performance, providers, remote-access, security,
self-hosting, integrations matrix with verified/unverified honesty),
website mirrors, SKILL.md. Gaps: no `docs/contributing` newcomer path
beyond CONTRIBUTING.md; `docs/internal/` audits age quickly (dates noted).

## Top recommendations (priority order)

1. **Publish packages** (npm scoped `@openscrape/*` is available; PyPI
   name `openscrape` is taken — choose e.g. `openscrape-ai` or publish
   under a different top-level name after a trademark/name check).
   Without distribution, download/dependent metrics cannot exist.
2. **Enable CodeQL + secret scanning + dependency review** in repo
   settings (zero-code-change, one settings visit).
3. **First tagged release** (`v0.1.0`) once #38/#39 merge — turns the
   release workflow from dead code into the distribution backbone.
4. **Seed external contribution surface**: scoped issues (done in this
   mission), enable Discussions, respond to first external PRs fast.
5. **Downstream integrations**: see `ANTHROPIC_ELIGIBILITY_REPORT.md`.
