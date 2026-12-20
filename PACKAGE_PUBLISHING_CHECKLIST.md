# Package Publishing Checklist — npm @openscrape/* (+ PyPI note)

Dry-run audited locally **2026-12-20** (`pnpm pack` + `npm publish
--dry-run` per package). **Nothing was published; no credentials were
used or requested.** Publishing requires maintainer account actions
listed at the end.

## Registry availability (verified today)

| Name | Status |
|---|---|
| `@openscrape/mcp-server`, `@openscrape/sdk`, `@openscrape/core`, `@openscrape/shared`, `@openscrape/scraper`, `@openscrape/extractor`, `@openscrape/browser`, `@openscrape/crawler`, `@openscrape/storage`, `@openscrape/config`, `@openscrape/api`, `@openscrape/cli` | **All 404 — available** |
| `openscrape` (unscoped npm) | **Taken** — unrelated package `openscrape@1.0.8` by `rantsroamer`. Do not squat or confuse; publish scoped only. |
| PyPI `openscrape` | 404 page on the JSON API, but the name is reported taken by an unrelated project in prior audit — **re-verify at publish time**; likely needs an alternate name (e.g. `openscrape-ai`). Blocking decision for maintainer. |

## Per-package dry-run results

12 tarballs packed (pnpm 10.34.9): api, browser, cli, config, core,
crawler, extractor, mcp-server, scraper, sdk, shared, storage.
Verified in each tarball: `dist/index.js` (+ `.d.ts`, sourcemap where
built), `package.json`, `LICENSE`. **No `workspace:*` specifiers leak**
(pnpm rewrites them to `0.1.0` in tarballs — confirmed by inspection).

### Blockers found (fix before first publish)

1. **`apps/mcp-server` has no `exports` field and npm removes its
   `bin` on dry-run:** `npm warn publish "bin[openscrape-mcp]" script
   name dist/index.js was invalid and removed`. npm expects bin values
   to be file paths like `./dist/index.js` *without* a spurious bare
   filename key mangling — actually the warning is that the resolved
   script name was invalid and npm **removed the bin entry**, meaning
   `npx @openscrape/mcp-server` / global `openscrape-mcp` would not
   exist. Cause: `"bin": {"openscrape-mcp": "./dist/index.js"}` is
   valid npm syntax, but `npm publish` auto-corrected it here —
   reproduce with `npm pkg fix` in `apps/mcp-server` and confirm the
   tarball keeps `bin`. Also add `exports` (`.` → dist) and `types`
   for consistency with the other packages. `dist/index.js` itself is
   executable with a `#!/usr/bin/env node` shebang ✓.
2. **No package has a `README.md` in its tarball** (`files: ["dist"]`
   excludes it; npm auto-includes README only if present in the packed
   set — here tarballs contain 5 files max: dist×3, package.json,
   LICENSE). npmjs.com pages will show only the description line.
   **Fix:** add `"README.md"` to each publishable package's `files`
   (root README or a short per-package readme) before publishing.
3. **`apps/web` has no `package.json`** but `pnpm pack` at repo root
   produced `openscrape-0.1.0.tgz` (1.0 MB, 288 files incl.
   `node_modules/.bin` symlinks) — the release script iterates
   `apps/*` dirs *with* a manifest, so CI won't pack it (verified:
   `scripts/release.mjs` filters by existing `package.json`), but a
   manual root `pnpm pack` would. Never publish from root; the
   checklist below uses the script/CI path only.
4. **Version coherence:** root + all 12 packages at `0.1.0` ✓
   (release script enforces equality). Tag for first publish: `v0.1.0`.

### Non-blockers (note)

- `@openscrape/sdk` depends only on `@openscrape/shared` ✓ minimal.
- `@openscrape/core` pulls `bullmq`+`ioredis` eagerly — acceptable
  (lazy runner selection at runtime), but consider documenting the
  Redis-optional nature on its npm page.
- Sourcemaps ship in tarballs (fine; ~2× size, useful for debugging).
- `engines` only declared at root (`node>=22.5, pnpm>=9`); add
  `"engines": {"node": ">=22.5.0"}` per package so npm warns
  correctly on old Node (pnpm isn't needed by consumers).

## Publish sequence (maintainer-only steps)

1. **npm account/org:** create/verify the `@openscrape` org on npmjs.com
   (maintainer browser session). Do not share tokens with agents.
2. **Fix blockers 1–2 + engines** on a release branch; re-run this
   dry-run until `npm publish --dry-run` shows `bin` retained and
   README included for mcp-server + sdk at minimum.
3. **Merge sequence** (#38 → #39 → #56 retargets) complete; `main` CI green.
4. **Tag** `v0.1.0` on `main` → `.github/workflows/release.yml` runs:
   version-match check → `scripts/release.mjs` (typecheck/lint/test/
   build/pack) → GitHub Release with tarballs.
5. **First publish:** set repo variable `PUBLISH_NPM=true` and secret
   `NPM_TOKEN` (org automation token, granular, **no** 2FA-bypass
   legacy tokens) → re-run release workflow → verify
   `npm view @openscrape/mcp-server` returns 0.1.0, then
   `npx @openscrape/mcp-server --help`-style smoke from a clean dir.
6. **Provenance (follow-up):** switch publish job to OIDC trusted
   publishing (`id-token: write`, npm provenance) once the first
   manual publish succeeds; then delete the long-lived token.
7. **PyPI (separate decision):** confirm `openscrape` name status;
   if taken, publish Python SDK as e.g. `openscrape-ai` via its own
   workflow (none exists yet — `sdks/python` has no CI publish job;
   adding one is a separate approved PR). Local build needs
   `python3 -m build` (install `build` in a venv; system python had
   neither `build` nor `setuptools` during this audit).

## Dry-run evidence (2026-12-20, this machine)

- `npm publish --dry-run --json` in `apps/mcp-server`: **succeeds as
  dry-run except bin-removal warning** (above); tarball 45,082 bytes,
  integrity sha512-sealed in output.
- Same in `packages/sdk-typescript`: clean (7,260 bytes, no warnings).
- Local toolchain: node v26.13.0, npm 11.20.0, pnpm 10.34.9,
  gh 2.103.3. CI pins node 22 — repack on CI before publishing.
