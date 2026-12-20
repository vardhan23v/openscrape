# Package Readiness Fixes — npm bin + READMEs (dry-run only)

**Nothing was published. No credentials/tokens were used or requested.**
Branch `fix/package-readiness` (from `f20c952` on `docs/release-readiness`
lineage). Toolchain: node v26.13.0, npm 11.20.0, pnpm 10.34.9 (CI pins
node 22 — repack on CI before publishing).

## 1. Root cause: `@openscrape/mcp-server` bin warning (corrected)

Prior claim (`PACKAGE_PUBLISHING_CHECKLIST.md` blocker 1): npm "removed
the bin entry". Evidence shows that is **not literally what npm does**:

- Warning reproduced: `npm publish --dry-run` in `apps/mcp-server` →
  `"bin[openscrape-mcp]" script name dist/index.js was invalid and removed`.
- Source (npm 11.20, `@npmcli/package-json/lib/normalize.js`,
  `normalizePackageBin`): `secureAndUnixifyPath("./dist/index.js")`
  computes `path.join(".", path.join("/", "./dist/index.js"))` =
  `"dist/index.js"`. Because that differs from the manifest value
  `"./dist/index.js"`, npm logs the "invalid and removed" message — but
  the next line is `pkg.bin[base] = binTarget`, i.e. the entry is
  **retained, rewritten without the `./` prefix**, not deleted.
  Verified directly: `./dist/index.js -> dist/index.js (WARNING)`,
  `dist/index.js -> dist/index.js (no-change)`.
- `pnpm pack` (the release path) never ran this normalizer: tarball
  `package.json` retained `"bin": {"openscrape-mcp": "./dist/index.js"}`
  verbatim, and `dist/index.js` has a `#!/usr/bin/env node` shebang and
  the executable bit (`chmod +x` in the build script). So the bin was
  never actually broken — but the warning is real, noisy, and would
  make `npm publish` auto-correct the manifest in the tarball.

**Fix applied** (`apps/mcp-server/package.json` only, per scope):
`"bin": {"openscrape-mcp": "dist/index.js"}` (no `./`), which is exactly
the value npm normalizes to → warning gone (evidence §4). Also added
for consistency with sibling packages (`packages/*`): `module`,
`types: ./dist/index.d.ts`, `exports` (`.` → types/import,
`./package.json`), plus `repository` (git+https, `directory:
apps/mcp-server`), `homepage` (repo URL), and
`engines: {"node": ">=22.5.0"}` (matches root).

> Residual (out of scope, one-line follow-up): `apps/cli` has the
> identical `"./dist/index.js"` bin pattern and still emits the same
> warning on `npm publish --dry-run` (verified §4). Its `pnpm pack`
> tarball retains a working `openscrape` bin. Fix when cli's manifest
> is next touched: drop the `./`.

## 2. Fixes applied

| Change | Files |
|---|---|
| mcp-server bin without `./`; + `module`/`types`/`exports`/`repository`/`homepage`/`engines` | `apps/mcp-server/package.json` |
| `files: ["dist"]` → `["dist", "README.md"]` | all 12 publishable `package.json` (`packages/{browser,config,core,crawler,extractor,scraper,sdk-typescript,shared,storage}`, `apps/{api,cli,mcp-server}`) |
| New short per-package `README.md` (name, description from manifest, `npm/pnpm install`, usage pointer to repo/docs; bin notes for mcp-server/cli, run note for api) | 12 new `README.md` in the same dirs |

No other manifest fields changed (scope: other 11 packages get only
the `files` change). `apps/web` untouched (no `package.json`).

## 3. Tarball inspection (all 12, `pnpm pack --pack-destination`)

Re-packed after fixes; inspected tar listing + inner `package.json`:

| Package | Files | README.md | LICENSE | `workspace:*` leak | bin in tarball |
|---|---|---|---|---|---|
| `@openscrape/api` | 6 | yes | yes | no (→ `0.1.0`) | — |
| `@openscrape/cli` | 6 | yes | yes | no | `openscrape: ./dist/index.js` (retained) |
| `@openscrape/mcp-server` | 6 | yes | yes | no | `openscrape-mcp: dist/index.js` (retained) |
| `@openscrape/browser` | 6 | yes | yes | no | — |
| `@openscrape/config` | 6 | yes | yes | no | — |
| `@openscrape/core` | 6 | yes | yes | no | — |
| `@openscrape/crawler` | 6 | yes | yes | no | — |
| `@openscrape/extractor` | 6 | yes | yes | no | — |
| `@openscrape/scraper` | 6 | yes | yes | no | — |
| `@openscrape/sdk` | 6 | yes | yes | no | — |
| `@openscrape/shared` | 6 | yes | yes | no | — |
| `@openscrape/storage` | 6 | yes | yes | no | — |

Each tarball: `dist/index.js` (+ `.d.ts`, `.js.map`), `package.json`,
`README.md`, `LICENSE` (pnpm/npm auto-include LICENSE from repo root).

Metadata re-verification: `license: MIT` in all 12 ✓. `repository` /
`homepage` / `engines`: present only in `mcp-server` (new) and root;
the other 11 still lack them (scope-limited; harmless — npm falls back
to description; add in a follow-up manifest pass if desired).

## 4. Dry-run evidence (commands + outputs summary)

Before fix, in `apps/mcp-server`: `npm publish --dry-run` →
`npm warn publish "bin[openscrape-mcp]" script name dist/index.js was
invalid and removed` (exit 0, tarball 4 files, no README).

After fix, same command → **no bin warning**, tarball now 5 files
incl. `982B README.md`, `total files: 5`, exit 0 (only the expected
"requires you to be logged in (dry-run)" notice).

Spot checks after fix: `packages/sdk-typescript` dry-run clean
(`612B README.md`, 5 files, no warnings). `apps/cli` dry-run still
shows the bin warning for `openscrape` (see §1 residual; README now
included, 743B).

Verification gates: `pnpm --filter @openscrape/mcp-server build` ✓
(ESM+DTS success, `dist/index.js` executable, shebang intact);
`pnpm typecheck` clean (exit 0). Manifest/README changes cannot affect
typechecking, but both were run anyway.

## 5. Registry re-verification (no credentials)

Verified `2026-12-20T18:58:05Z` via `https://registry.npmjs.org/`:

- All 12 `@openscrape/*` names → **404 (available)**:
  api, cli, mcp-server, browser, config, core, crawler, extractor,
  scraper, sdk, shared, storage.
- Unscoped `openscrape` → **taken** (`openscrape@1.0.8`, unrelated
  owner). Note only: always publish scoped; do not squat.
- PyPI `openscrape` JSON API → **404** at verification time. This
  conflicts with the prior audit's "reported taken" note: a 404 can
  also mean reserved/previously-owned names are not publicly visible.
  Maintainer must re-verify at upload time (see §7).

## 6. Release workflow provenance readiness (docs only — no workflow edit)

Current `.github/workflows/release.yml`: tag/`workflow_dispatch` →
verify → `scripts/release.mjs` pack → GitHub Release; npm publish is
opt-in via `vars.PUBLISH_NPM == 'true'` + `secrets.NPM_TOKEN` and
`pnpm -r publish --access public`. **Not edited** (would require
secrets/account setup). Exact OIDC trusted-publishing steps for the
maintainer to do later:

1. npmjs.com: sign in as org `@openscrape` owner → package (or org
   trusted publishers) → "Trusted Publisher" → GitHub Actions,
   organization/user `vardhan23v`, repository `openscrape`, workflow
   filename `release.yml`, environment (leave blank unless used).
   For a first-ever publish of a new package, create it by publishing
   once with a token (or via `npm publish` interactively), then attach
   the trusted publisher.
2. Workflow job: add `permissions: id-token: write` (keep
   `contents: write` for the GitHub Release step), and
   `actions/setup-node` with `registry-url: https://registry.npmjs.org`.
   Do **not** set `NODE_AUTH_TOKEN` on that job.
3. Publish step: `npm publish --provenance --access public` per package
   (npm ≥ 9.5 generates provenance from the OIDC token), or
   `pnpm -r publish --access public --provenance` if the installed pnpm
   version forwards provenance flags — verify on a dry tag first.
   Provenance requires a public repo + public package.
4. Remove `NPM_TOKEN` secret and the `PNPM … _authToken` config line
   once trusted publishing works; keep `vars.PUBLISH_NPM` gate if
   desired. Test with `workflow_dispatch` before a tag release.

## 7. PyPI (`sdks/python`) — static validation only, no rename

Local `python3` (3.15.3) has **no `build` and no `setuptools`**
(`ModuleNotFoundError` for both) and installing them was avoided per
scope, so no wheel/sdist was built. Static validation of
`sdks/python/pyproject.toml` (parsed with `tomllib`): name
`openscrape`, version `0.1.0`, `requires-python >=3.9`, build-system
`setuptools>=68` / `setuptools.build_meta`, `readme = README.md`
(exists), `license = {text = "MIT"}` (note: PEP 639 prefers an SPDX
string in newer setuptools; `{text=}` still builds), packages
`["openscrape"]` with `py.typed` package-data (present:
`__init__.py`, `client.py`, `py.typed`). No CI publish job exists for
Python — adding one is a separate maintainer-approved PR.

Maintainer decision pending (do not rename now): (a) try uploading as
`openscrape` — if PyPI rejects it as owned/reserved, (b) publish as
`openscrape-ai` or `openscrape-sdk` and update `pyproject.toml` name +
this doc. Either way, build in CI/venv with
`python3 -m build` in an isolated env before upload.

## 8. Complete publish sequence (maintainer only)

1. Apply the one-line cli bin fix (§1 residual) when convenient; merge
   this branch; CI green (node 22 repack).
2. npm account: create/verify the `@openscrape` org (browser session).
3. Tag `v0.1.0` (must match root + all package versions, enforced by
   `release.yml` + `scripts/release.mjs`) → workflow packs 12 tarballs
   and creates the GitHub Release.
4. First publish: either set `vars.PUBLISH_NPM=true` + `NPM_TOKEN`
   (granular automation token) and re-run, or use interactive
   `npm publish --access public` per package in dependency order
   (shared/config/browser → … → core/sdk → api/cli/mcp-server).
   `pnpm -r publish` handles ordering/workspace rewriting.
5. Verify `npm view @openscrape/mcp-server` → 0.1.0; smoke-test from a
   clean dir: `npx @openscrape/mcp-server` (MCP stdio) and
   `npx @openscrape/cli --help`-style check.
6. Switch to OIDC trusted publishing (§6); delete the long-lived token.
7. PyPI separate (§7): maintainer name decision, then build + upload
   (e.g. via PyPI trusted publishing in a new workflow, separate PR).
