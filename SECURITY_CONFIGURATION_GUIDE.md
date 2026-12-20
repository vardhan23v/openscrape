# Security Configuration Guide — GitHub Settings

Exact maintainer-only steps to enable GitHub security features for
`vardhan23v/openscrape`. **None of this was changed by agents** — repo
settings require the maintainer's browser session. Current verified
state (GitHub API, 2026-12-20) is noted per item so you can confirm
each toggle took effect.

Repo: <https://github.com/vardhan23v/openscrape/settings>

## 1. CodeQL code scanning — currently OFF (no workflow)

CodeQL needs a workflow file (issue #55 tracks the config-only PR);
enabling the setting alone does nothing without it.

1. Land the CodeQL workflow (PR from issue #55:
   `.github/workflows/codeql.yml`, `javascript-typescript`,
   on push to `main`, PRs to `main`, weekly schedule).
2. Settings → **Code security** → Code scanning → CodeQL: confirm
   "Setup" shows the workflow-based configuration (not default setup;
   the two conflict — use workflow-based only).
3. First run: Actions tab → CodeQL → check it completes; results land
   in **Security → Code scanning alerts**.

Verify: `gh api repos/vardhan23v/openscrape/code-scanning/analyses`
returns analyses after the first run.

## 2. Secret scanning — currently ON (partial)

API state today: `secret_scanning=enabled`,
`secret_scanning_push_protection=enabled`,
`secret_scanning_non_provider_patterns=disabled`,
`secret_scanning_validity_checks=disabled`.

1. Settings → **Code security** → Secret scanning.
2. Enable **Push protection** if not already (API says enabled — confirm in UI).
3. Enable **Non-provider patterns** (generic secrets) and
   **Validity verification** (checks leaked keys are live) — both
   currently disabled; these close the "obvious but unlisted secret"
   gap (e.g. a pasted bearer token in an issue).
4. Optional: enable **Custom patterns** later for internal tokens.

Verify: `security_and_analysis` in
`gh api repos/vardhan23v/openscrape` shows `enabled` for all four.

## 3. Dependabot security updates — currently OFF

API state: `dependabot_security_updates=disabled` (version-update
Dependabot *is* configured via `.github/dependabot.yml` — that's
separate and already working).

1. Settings → **Code security** → Dependabot → enable
   **Dependabot security updates** (auto-PRs for vulnerable deps).
2. Also enable **Dependabot alerts** under the same section
   (usually on by default when security updates are on).
3. Skim `.github/dependabot.yml`: versions config is good (weekly npm
   grouped, major-version guard, monthly actions/docker). Consider
   adding `package-ecosystem: github-actions` already present ✓.

Verify: `dependabot_security_updates.status == "enabled"`.

## 4. Private vulnerability reporting — currently OFF

API: `GET .../private-vulnerability-reporting` → `{"enabled":false}`.
`SECURITY.md` already promises GitHub Advisories reporting — enabling
this makes that promise operable.

1. Settings → **Code security** → Private vulnerability reporting →
   **Enable**.
2. Confirm `SECURITY.md` link resolves:
   <https://github.com/vardhan23v/openscrape/security/advisories/new>

Verify: endpoint returns `{"enabled":true}`.

## 5. GitHub Discussions — currently OFF

1. Settings → **Features** → Discussions → **Enable**.
2. Suggested categories: Announcements (maintainer-only),
   General Q&A, Ideas, Show and tell.
3. Pin a welcome post linking `SUPPORT.md` + `CONTRIBUTING.md`.

Verify: `has_discussions: true` in repo API.

## 6. Branch protection (`main`) — currently NONE (rulesets: `[]`)

Settings → **Branches** → Add classic branch protection rule
(or Rules → Rulesets → New ruleset targeting `main`). Recommended:

- Branch name pattern: `main`
- ✅ Require a pull request before merging
- ✅ Require approvals: **1** (self-approval is not possible for the
  sole maintainer on own PRs — if GitHub blocks self-merge, the
  pragmatic setting for a solo repo is: require PR + status checks,
  approvals = 0/1-with-bypass. Decide consciously; a solo maintainer
  cannot satisfy "1 approval" on their own PRs without a second
  account, which must never be faked.)
- ✅ Require status checks to pass before merging, requiring:
  `Node 22 on ubuntu-latest`, `Node 22 on macOS-latest` — exact job
  names from `.github/workflows/ci.yml` (`test` matrix). Add
  `Docker image`, `Packed package install`,
  `PostgreSQL + Redis integration` once #38/#39 land.
- ✅ Require branches to be up to date before merging
- ✅ Do not allow bypassing the above settings (or document the
  emergency exception here if you keep one)
- ✅ Require linear history **off** (repo merges with merge commits;
  keep consistent) — or on, your choice, applied uniformly.
- ✅ Restrict deletions / block force pushes (defaults in the rule).
- Also: Settings → General → **Delete branches on merge: ON**
  (currently `false`) so merged-stack branches clean themselves up.

Verify: `gh api repos/vardhan23v/openscrape/branches/main/protection`
returns the rule; `rulesets` lists it if using rulesets.

## 7. Suggested order (15 minutes)

1. Discussions on (1 click) → 2. Private vulnerability reporting →
3. Dependabot security updates → 4. Secret scanning extras →
5. Branch protection → 6. Land CodeQL workflow (#55) → confirm first
CodeQL run → 7. Full re-verification via the API endpoints above.
