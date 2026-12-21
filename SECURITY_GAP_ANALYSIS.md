# Security Gap Analysis — `vardhan23v/openscrape`

**Date:** 2026-12-21 · **Branch:** `feat/security-hardening` · **Scope:** read-only
verification (`gh api` GETs only). No repository setting was changed by this work;
settings require the maintainer (checklist in §5). Companion doc:
`SECURITY_CONFIGURATION_GUIDE.md` (maintainer UI steps from the previous audit).

## 1. Verified current state (API, re-checked 2026-12-21)

`GET repos/vardhan23v/openscrape` → `security_and_analysis`:

```json
{"dependabot_security_updates":{"status":"disabled"},
 "secret_scanning":{"status":"enabled"},
 "secret_scanning_non_provider_patterns":{"status":"disabled"},
 "secret_scanning_push_protection":{"status":"enabled"},
 "secret_scanning_validity_checks":{"status":"disabled"}}
```

| Setting | API field / endpoint | Value |
| --- | --- | --- |
| Secret scanning | `secret_scanning.status` | `enabled` |
| Push protection | `secret_scanning_push_protection.status` | `enabled` |
| Non-provider (generic) patterns | `secret_scanning_non_provider_patterns.status` | `disabled` |
| Validity checks | `secret_scanning_validity_checks.status` | `disabled` |
| Dependabot security updates | `dependabot_security_updates.status` | `disabled` |
| Private vulnerability reporting | `GET .../private-vulnerability-reporting` | `{"enabled":false}` |
| Discussions | `has_discussions` | `false` |
| Branch protection | `GET .../branches/main/protection` | 404 "Branch not protected" |
| Rulesets | `GET .../rulesets` | `[]` |
| CodeQL | `.github/workflows/` contents + `.../actions/workflows` | absent (only `ci.yml`, `release.yml`) |
| Dependabot version updates | `.github/dependabot.yml` | configured (npm weekly, actions/docker monthly; **pip added by this branch**, §3) |

## 2. `SECURITY.md` promises vs. actual settings

| `SECURITY.md` promise | Reality | Gap |
| --- | --- | --- |
| "Report privately through GitHub's Security Advisories" (`/security/advisories/new`) | PVR `enabled:false` — that URL does not accept reports; only the email fallback works | **Mismatch (High)** — sensitive reports are pushed to email, and reporters have no private, tracked channel |
| "acknowledgement within 3 business days … status update within 10" | Process promise; unverifiable via API, and unenforceable without PVR intake | Depends on fix #1 |
| Deployment guidance: "Keep dependencies patched (`pnpm audit`, Dependabot/renovate)" | Version-update Dependabot **is** on via `dependabot.yml`, but Dependabot *security* updates are `disabled` — no automatic PRs for newly disclosed vulns in existing deps | **Partial mismatch (Medium)** |
| Supported versions `0.1.x` on `main` | No branch protection on `main` (404 above, rulesets `[]`) — a direct/force push can land unreviewed, CI-free code on the supported branch | **Gap (High)** |
| Scope/threat model (`docs/security.md`) | No SAST: no CodeQL workflow existed, so no query-based detection for e.g. new SSRF/command-injection paths | **Gap (Medium)** — workflow added by this branch (§4), inert until merged + first run |
| (implicit) secrets hygiene | Secret scanning + push protection on, but generic-pattern and validity checks off: an unlisted-format token (e.g. a pasted bearer token) is not caught, and leaks aren't confirmed live/revoked | **Gap (Medium/Low)** |

## 3. Dependabot review (`.github/dependabot.yml`)

Existing config is sound and **not** reworked: npm weekly with
dev/production groups, `open-pull-requests-limit: 10`, semver-major ignored
for version updates; `github-actions` and `docker` (`/docker`, where the
`Dockerfile` lives) monthly.

Change made on this branch (safe, one block):

- Added `package-ecosystem: pip`, `directory: "/sdks/python"`, monthly.
  Rationale: `sdks/python/pyproject.toml` is a recognised pip manifest
  (Dependabot's python file fetcher accepts `pyproject.toml`), and the SDK
  is published from it. Today `dependencies = []` (stdlib-only client), so
  expect **zero PRs** until the first real dependency is added — the block
  exists so that future dependency is covered from day one, for ~0 cost.
  Build-only `setuptools>=68` is unconstrained; note it, don't pin-chase it.
- Not changed: no `uv`/`poetry` ecosystem (no such lockfile exists), no
  npm schedule/group changes (nothing in them is broken). Once security
  updates are enabled (§5), confirm a major-version security fix still
  arrives despite the semver-major version-update ignore.

## 4. CodeQL workflow (implemented on this branch)

`.github/workflows/codeql.yml` — GitHub's standard advanced-setup template,
adapted:

- **Language:** `javascript-typescript` only (the repo's product code).
  Python SDK (`sdks/python`, stdlib-only) is **not** covered yet; follow-up
  proposal: add a second `python` job with `build-mode: none` — cheap, but
  out of this branch's scope. Dockerfiles/workflows are not CodeQL's job.
- **Triggers:** push to `main`, PRs to `main`, weekly schedule
  (`24 5 * * 1`, so new queries surface without code changes),
  `workflow_dispatch`.
- **Permissions (minimal):** job-level `contents: read` +
  `security-events: write` only. Nothing else.
- **Build mode: `none`** — chosen over `autobuild`/`manual`. JS/TS
  extraction is source-only, so no `pnpm install` (and no Playwright/
  Chromium download that install scripts pull in). Trade-off: unresolved
  workspace/path-alias imports may reduce data-flow coverage; if alerts
  look sparse, upgrade to a manual step (`pnpm install --frozen-lockfile`
  + `pnpm build`) — noted as a `shortcut:` comment in the workflow.
- **Queries:** default set first; consider `security-extended` only after
  the baseline alert volume is known (noise vs. signal is a maintainer call).
- **Actions:** `github/codeql-action/{init,analyze}@v4`, `actions/checkout@v4`
  — mutable major tags, following this repo's existing convention everywhere
  in `ci.yml`/`release.yml`. Trade-off in §6.

This file alone changes nothing in settings: CodeQL starts producing alerts
once the workflow lands on `main` (and on PRs opened from branches containing
it). Do **not** also enable GitHub's "default setup" — workflow-based and
default setup conflict; pick the workflow.

## 5. Maintainer-only checklist (exact UI paths + verification)

Repo → **Settings** (gear) for all of the below. Companion detail:
`SECURITY_CONFIGURATION_GUIDE.md`.

1. **Private vulnerability reporting** (fixes the §2 mismatch):
   Settings → **Code security** → *Private vulnerability reporting* →
   Enable. Verify the `SECURITY.md` link
   `…/security/advisories/new` loads the reporting form.
   Verify: `gh api repos/vardhan23v/openscrape/private-vulnerability-reporting --jq .enabled` → `true`
2. **Dependabot security updates + alerts:**
   Settings → **Code security** → *Dependabot* → enable **Dependabot
   security updates** and **Dependabot alerts**.
   Verify: `gh api repos/vardhan23v/openscrape --jq .security_and_analysis.dependabot_security_updates.status` → `enabled`
3. **Secret scanning extras:**
   Settings → **Code security** → *Secret scanning* → enable
   **Non-provider patterns** and **Validity verification** (push protection
   and base scanning are already on — just confirm in UI).
   Verify: `security_and_analysis` shows all four fields `enabled`
4. **Branch protection on `main`:**
   Settings → **Branches** → *Add branch protection rule* (or
   **Rules → Rulesets → New ruleset** targeting `main`): require a PR,
   require status checks (`Node 22 on ubuntu-latest`,
   `Node 22 on macOS-latest`, `Packed package install`,
   `PostgreSQL + Redis integration`, `Docker image` — job names as in
   `ci.yml`), require branches up to date, block force-push/deletion.
   Solo-maintainer caveat: requiring 1 approval blocks self-merge of your
   own PRs; use approvals = 0 (or a documented bypass) consciously — never
   fake a second approver. Also Settings → **General** → *Delete branches
   on merge* ON.
   Verify: `gh api repos/vardhan23v/openscrape/branches/main/protection` returns the rule (not 404)
5. **Discussions** (low security value; keeps non-vuln questions out of
   public issues): Settings → **General** → *Features* → Discussions →
   Enable; add Announcements/Q&A/Ideas categories.
   Verify: `gh api repos/vardhan23v/openscrape --jq .has_discussions` → `true`
6. **CodeQL:** merge this branch → Actions tab → first *CodeQL* run green →
   **Security → Code scanning alerts** populated.
   Verify: `gh api repos/vardhan23v/openscrape/code-scanning/analyses` returns analyses

## 6. Workflow gaps (documented, not changed here)

- **`release.yml`:** top-level `permissions: contents: write` covers the
  whole workflow, including the `pnpm -r publish` step (guarded by
  `vars.PUBLISH_NPM`). Scope is *necessary* for `softprops/action-gh-release`
  but broader than needed for every step — every action in that job inherits
  contents-write if compromised. Recommendation (maintainer PR, not here):
  move permissions to job level as-is (no functional change today) and
  treat `softprops/action-gh-release@v2` updates with extra care; longer
  term, split publish into its own job/workflow with only the secrets it needs.
- **`ci.yml`:** no `permissions:` block at all, so jobs run with the repo's
  default token permissions. CI never writes to the repo (`docker` job is
  `push: false`, `packages` packs to `$RUNNER_TEMP`). Recommendation:
  add top-level `permissions: contents: read` — safe by inspection, but
  left for a maintainer-reviewed PR rather than slipped in here.
- **Action pinning:** every workflow (incl. the new CodeQL one) pins by
  mutable major tag (`@v4`, `@v6`, …), never by commit SHA. Tags can be
  re-pointed by an upstream compromise, but Dependabot's monthly
  `github-actions` updates make tag bumps one-click. Trade-off accepted
  repo-wide for now; if pinning is adopted later, start with `release.yml`
  (contents-write + npm publish = highest blast radius) and let Dependabot
  manage the `…# vX.Y.Z` SHA comments.

## 7. Heavyweight-dependency check

This branch adds **no dependencies**: diff is limited to
`.github/workflows/codeql.yml`, `.github/dependabot.yml`, and this file.
`package.json`, `pnpm-lock.yaml`, and `sdks/python/pyproject.toml` are
untouched; the CodeQL actions are workflow references only, not packages.

## 8. Gap summary by severity

| Severity | Gap | Fix owner |
| --- | --- | --- |
| High | PVR disabled while `SECURITY.md` promises advisories | Maintainer (§5.1) |
| High | No branch protection/rulesets on `main` | Maintainer (§5.4) |
| Medium | Dependabot security updates disabled | Maintainer (§5.2) |
| Medium | No CodeQL/SAST | This branch lands workflow; maintainer merges + confirms (§5.6) |
| Medium/Low | Secret-scan generic patterns + validity checks off | Maintainer (§5.3) |
| Low | Discussions off (support questions drift to public issues) | Maintainer (§5.5) |
| Low | `release.yml` broad `contents: write`; `ci.yml` no permissions block; tag (not SHA) pinning | Future maintainer PR (§6) |
| Info | Python SDK not in Dependabot/CodeQL scope | pip block added here; CodeQL python job = follow-up (§3, §4) |
