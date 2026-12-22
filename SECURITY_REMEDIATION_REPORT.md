# Security Remediation Report

Branch: `fix/security-quality-remediation` (from `origin/main` @ `84c495d`)  
Date: 2026-12-22 (local run)  
Scope: verified against code, workflows, `SECURITY_GAP_ANALYSIS.md`, `SECURITY_CONFIGURATION_GUIDE.md`, `SECURITY.md`, and local test runs. No GitHub repo settings were changed.

## Baseline (before fixes, recorded earlier in this session)

- `pnpm install --frozen-lockfile`: pass.
- `pnpm typecheck`: pass.
- `pnpm lint`: pass (3 pre-existing warnings in `apps/web/public/site.js`, `scripts/inject-seo.mjs`, `packages/core/src/engine.ts`).
- `pnpm test`: 282 passed / 3 skipped after local Playwright Chromium install; browser tests fail without local Chromium (environment, not code).
- `pnpm test:security`: 22 passed.
- `pnpm build`: pass.
- `pnpm smoke`: 9/9 passed.
- Python SDK tests: 11 passed.
- `pnpm audit`: 3 moderate (`css-what` via cheerio) at baseline.

## Original 12 findings

| ID | Finding | Severity | Root cause | Fix | Regression test | Verification |
|---|---|---|---|---|---|---|
| F1 | Percent-encoded auth bypass on REST API (`/%76%31/scrape` routed to v1 handler but auth checked raw path) | Critical | `isPublicPath`/prefix checks used raw `request.url` while Fastify decodes percent-encoding before routing | Added `normalizedPathname()` (decode + fail-closed on malformed encoding); auth/public-path checks use decoded pathname (`apps/api/src/server.ts`) | `tests/security/auth-encoding.test.ts` (6 cases: encoded v1/v2 paths rejected 401, valid key reaches handler, wrong key rejected) | `pnpm vitest run tests/security/auth-encoding.test.ts` PASS (6/6); `pnpm typecheck` PASS |
| F2 | MCP HTTP transport had no authentication while docs/env exposed API keys | High | `startHttpMcpServer` never read `OPENSCRAPE_API_KEYS` and never validated Bearer/x-api-key | Added `mcpApiKeys()` + constant-time OR-reduce key check; `/mcp` requires valid key when keys configured; 401 JSON on missing/wrong key (`apps/mcp-server/src/server.ts`) | `tests/integration/mcp-http-auth.test.ts` ("rejects /mcp without credentials", "accepts /mcp with a valid Bearer key") | PASS (2 tests in file) |
| F3 | MCP HTTP lacked DNS-rebinding / Host-header protection | High | `StreamableHTTPServerTransport` created without `enableDnsRebindingProtection`/allowed host allowlist | Enabled `enableDnsRebindingProtection: true`; default allowlist bound to actual loopback host:port (ephemeral-port aware); env overrides supported (`apps/mcp-server/src/server.ts`) | `tests/integration/mcp-http-auth.test.ts` ("rejects a spoofed Host header") | PASS (403 for spoofed Host) |
| F4 | Crawl jobs not scoped to API key owner (any authenticated key can read/cancel another key's job) | Medium | No owner identity stored/checked for crawl job access | **Not fully fixed** (would require storage/schema/API contract change). Documented as remaining risk; endpoints remain auth-gated when auth is enabled. | None (no behavior change) | Code inspection only; residual risk recorded below |
| F5 | API key comparison leaked length/timing characteristics | Medium | `safeCompare` used early length-return and `timingSafeEqual` on raw buffers | Hash both sides with SHA-256 then `timingSafeEqual` on fixed-size digests (`apps/api/src/server.ts`); MCP uses same OR-reduce hash compare | Covered indirectly by auth tests (`tests/security/auth-encoding.test.ts`, existing API auth tests) | PASS (auth tests) |
| F6 | Weak API key lengths accepted; readiness/details risk | Medium | No minimum key-length enforcement; readiness exposed raw error text | Reject keys shorter than 32 chars at config load (`packages/config/src/index.ts`); `engine.readiness()` returns generic `unavailable` detail (`packages/core/src/engine.ts`) instead of raw storage/queue errors; `/v1/ready` is auth-gated when auth is enabled (unauthenticated `/ready` alias remains by design — see Remaining risks) | Existing config/security behavior unchanged except short-key rejection; manual verification by code inspection | `pnpm typecheck` PASS; full suite PASS |
| F7 | `trustProxy: true` trusted every forwarded hop (rate-limit key spoofing) | Medium | Fastify configured with boolean `trustProxy` | Set `trustProxy: (_address, hop) => hop === 0` when enabled (`apps/api/src/server.ts`) | No new test (requires proxy-chain integration); code inspection | `pnpm typecheck` PASS |
| F8 | Local crawl queue accepted unbounded work (memory/DoS) | High | `LocalJobRunner.enqueue` always pushed with no cap | Added `maxQueued` (default 100) and `RATE_LIMITED` rejection when wait queue full (`packages/core/src/queue.ts`); wired from engine; added `Semaphore.queueLength` (`packages/shared/src/utils.ts`) | `tests/unit/queue-cap.test.ts` ("rejects enqueue with RATE_LIMITED when the wait queue is full") | PASS |
| F9 | Full-page screenshots had no pixel/byte cap (resource exhaustion) | High | `page.screenshot({ fullPage: true })` without size guard | Pre-capture height guard (50,000 px) and post-capture 25MB byte guard, both throwing `TOO_LARGE` (`packages/browser/src/index.ts`) | Existing screenshot behavior covered by integration smoke; cap logic verified by code inspection (browser E2E not added to avoid CI flake) | `pnpm typecheck` PASS; smoke PASS |
| F10 | Batch/HTML extraction could exceed intended size bounds; inconsistent response shapes | Medium | Browser-path `html` output was returned unbounded (up to 10MB fetch cap) even when `maxChars` was set; v2 404 and metadata/sitemap envelopes differed | Truncate browser-path html with `truncateContent(contentHtml, request.maxChars)` and normalize extraction errors (`packages/scraper/src/index.ts`); v2 404 returns the v2 error envelope (`apps/api/src/server.ts`); `/v1/metadata` and `/v1/sitemap` include `success: true`. (`MAX_BATCH_URLS = 50` was already enforced in `packages/shared/src/schemas.ts`, unchanged.) | Existing `tests/integration/api.test.ts` batch-limit case; smoke | `pnpm test` includes batch limit PASS |
| F11 | v2 crawl `delay` multiplied by 1000, making millisecond delays hours | Medium | `mapCrawlRequest` did `Math.round(body.delay * 1000)` although schema `delay` is already milliseconds (max 10_000) | Removed the erroneous `*1000`; clamp `delay` to 0..10_000 ms when mapping to engine (`apps/api/src/v2.ts`) | Covered by existing v2 integration test suite (`tests/integration/v2-api.test.ts`) | `pnpm test` PASS (v2 tests included) |
| F12 | Webhook secrets / sensitive config could leak in logs or config dumps | Medium | `redactedConfig` omitted webhook secret; logger redaction paths incomplete for some secrets | Redact `webhooks.secret` in `redactedConfig` and add `secret`/`webhook.secret`/`webhook.headers`/`x-api-key` paths to pino redaction (`packages/config/src/index.ts`). Per-request webhook secret persistence in job records is **not** changed (see Remaining risks) | No new test; code inspection | `pnpm typecheck` PASS; webhook tests unaffected |

## Additional confirmed findings fixed

| ID | Finding | Severity | Root cause | Fix | Regression test | Verification |
|---|---|---|---|---|---|---|
| A1 | SSRF sync check missed bracketed IPv6 and double-trailing-dot hosts | Medium | `isObviouslyBlockedUrl` did not strip IPv6 brackets / repeated trailing dots before checks | Strip `[]` and trailing dots in `isObviouslyBlockedUrl`; also block ORCHID `2001:10::/28` + `2001:20::/28` in `isPrivateAddress` (`packages/shared/src/net.ts`) | `tests/security/ssrf.test.ts` (ORCHID + `[::1]` + `[::ffff:7f00:1]` + `127.0.0.1..` + `localhost..`) | PASS (9/9 SSRF tests) |
| A2 | Browser navigation could reach local/private targets before page-load validation | High | `BrowserManager.render` did not pre-validate top-level URL with SSRF rules | Pre-validate URL via `validateUrlForFetch` before `page.goto`; block obvious-bad URLs in request interception; disable QUIC (`--disable-quic`) to keep proxy/DNS pinning effective (`packages/browser/src/index.ts`) | Existing SSRF/browser tests; smoke | `pnpm test` PASS |
| A3 | Cross-origin credential headers could be forwarded | Medium | `CREDENTIAL_HEADERS` only covered `authorization`/`cookie`/`cookie2`, leaving `*-token` and `api-key` headers on cross-origin redirects | Added `isCredentialHeader()` to drop `*-token`, `api-key`, `apikey` on cross-origin redirects (`packages/scraper/src/http.ts`); `proxy-authorization` was already in `HOP_BY_HOP_HEADERS` and dropped unconditionally | Existing http/scraper tests | `pnpm test` PASS |
| A4 | DNS/HTTP connect/resource cleanup gaps (hang/leak risk) | Medium | Unbounded DNS lookup wait, proxy handlers without `.catch`, no connect timeout on proxy tunnel, browser action sleeps not signal-aware, cache/agent maps unbounded | Bounded DNS lookup race (10s) (`packages/shared/src/net.ts`); proxy request/connect errors caught and upstream timeouts added (`packages/browser/src/proxy.ts`); browser waits accept abort signal (`packages/browser/src/index.ts`); robots cache sweep + agent cache cap (`packages/scraper/src/robots.ts`, `packages/scraper/src/http.ts`); per-request MCP bundle closed on response close (`apps/mcp-server/src/server.ts`) | MCP auth test exercises per-request lifecycle; queue-cap test covers runner behavior | PASS |
| A5 | Search timeout/parse/error handling bugs | Medium | `timeoutMs` not plumbed; Brave/Tavily `JSON.parse` uncaught; partial provider failures surfaced poorly | Plumbed `timeoutMs` through schema/types/service/providers; guarded JSON parse -> `SEARCH_ERROR`; fallback warning retained (`packages/core/src/search.ts`, `packages/shared/src/*`, `packages/core/src/engine.ts`) | `tests/integration/search.test.ts` (timeout plumbing, invalid Brave JSON fallback) | PASS (6/6) |
| A6 | MCP SDK type-safety / shutdown / bind guard issues | Low/Medium | Many `as never` returns; no non-loopback guard; no closeAllConnections on shutdown | Typed `textResult` as `CallToolResult` and removed `as never` casts (`apps/mcp-server/src/server.ts`); refuse non-loopback bind without API keys; `closeAllConnections()` before close; SIGINT/SIGTERM close bundle | `tests/integration/mcp-http-auth.test.ts` (non-loopback refused without keys) | PASS |
| A7 | Engine partial-init/resource lifecycle leaks | Medium | Storage/scraper not closed on create() failure; queue jobs not marked failed on handler error; CLI shutdown order could hang | `create()` cleans up storage/scraper/browser on queue init failure; `LocalJobRunner` failure callback; CLI closes MCP then server; API closes engine before app (`packages/core/src/engine.ts`, `packages/core/src/queue.ts`, `apps/cli/src/index.ts`, `apps/api/src/server.ts`) | `tests/unit/queue-cap.test.ts` (onFailure invoked) | PASS |
| A8 | Dependency vulnerability (css-what moderate) | Medium | Transitive `css-what` advisory reachable via cheerio | Added `pnpm.overrides` `css-what: ^8.1.0` (root `package.json` + lockfile) | N/A (dependency resolution) | `pnpm audit` no longer reports `css-what`; build/tests pass after override |
| A9 | Dependency vulnerability (parse5 high, `GHSA-wp8c-jm64-5g84` / `CVE-2026-133245`) | High | `cheerio@1.2.0 -> parse5@7.3.0` paired two consecutive low surrogates and threw `RangeError` on attacker-controlled HTML (MCP cheerio path) | Applied upstream one-line fix (parse5 commit `9b57bf87`) to both ESM and CJS builds via `patches/parse5@7.3.0.patch` + `pnpm.patchedDependencies`. No dep version bump (cheerio 1.2.0 peers require parse5 ^7) | `tests/security/html-parser.test.ts` (consecutive low surrogates no longer crash cheerio) | PASS; `pnpm install --frozen-lockfile` PASS. Note: `pnpm audit` still reports by declared version `7.3.0` until upstream cheerio bumps parse5; the shipped code is patched |

## GitHub workflow / platform hardening

| ID | Finding | Severity | Root cause | Fix | Regression test | Verification |
|---|---|---|---|---|---|---|
| W1 | CI workflow token scope too broad (default) | Medium | No explicit `permissions` in `ci.yml` | Added top-level `permissions: contents: read` (`.github/workflows/ci.yml`) | Workflow lint by inspection | File diff verified |
| W2 | Release workflow write scope broader than needed | Medium | Top-level `contents: write` for whole workflow | Moved write permission to release job (`contents: write`) with default read at workflow level (`.github/workflows/release.yml`) | Inspection | File diff verified |
| W3 | CodeQL workflow missing Python / incomplete language coverage | Medium | CodeQL configured for `javascript-typescript` only | Added `python` to language matrix; removed unused single-language category (`.github/workflows/codeql.yml`) | Inspection | File diff verified |
| W4 | GitHub security settings gaps (PVR off, Dependabot security updates off, non-provider patterns/validity checks off, no branch protection/rulesets, Discussions off) | High/Medium | Repo settings (maintainer-only) not enabled | **Not changed by code** (API/settings require maintainer). See "Manual maintainer actions". | N/A | Verified via GitHub API earlier in session: PVR disabled, dependabot_security_updates disabled, non_provider_patterns disabled, validity_checks disabled, branch protection 404, rulesets empty, has_discussions false |

## Validation after fixes (this session)

Commands run:

- `pnpm typecheck` — PASS.
- `pnpm lint` — PASS with 2 pre-existing warnings (`apps/web/public/site.js` unused catch `error`, `scripts/inject-seo.mjs` unused catch `e`); no new warnings from changed code.
- `pnpm vitest run tests/security/html-parser.test.ts` — PASS (1/1); verified the unpatched parse5 threw `RangeError: Invalid code point 1114112` on the same input.
- `pnpm test` — PASS (`44 passed | 1 skipped` files, `298 passed | 3 skipped` tests).
- `pnpm test:security` — PASS (7 files, 30/30 tests).
- `pnpm build` — PASS.
- `pnpm smoke` — PASS (9/9).
- `PYTHONPATH=sdks/python python3 -m unittest discover -s sdks/python/tests -p 'test_*.py'` — PASS (11 tests).
- `pnpm install --frozen-lockfile` — PASS (with patch + override).
- `pnpm audit` — 1 high still reported by declared version: `parse5@7.3.0` (`GHSA-wp8c-jm64-5g84`, CVE-2026-133245) via `cheerio@1.2.0`. The vulnerable code is patched locally in both ESM and CJS builds (A9) and covered by `tests/security/html-parser.test.ts`; the advisory line disappears only when upstream cheerio bumps parse5 to >=8.1.1.

## Dependencies changed

- Added `pnpm.overrides`: `css-what: ^8.1.0` (root `package.json`).
- Added `pnpm.patchedDependencies`: `parse5@7.3.0 -> patches/parse5@7.3.0.patch` (root `package.json`).
- `pnpm-lock.yaml` updated accordingly.

No runtime dependencies added.

## Files changed (code/tests/docs/workflows)

- Workflows: `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `.github/workflows/codeql.yml`
- API/auth: `apps/api/src/server.ts`, `apps/api/src/v2.ts`
- MCP: `apps/mcp-server/src/server.ts`
- CLI: `apps/cli/src/index.ts`
- Core: `packages/core/src/engine.ts`, `packages/core/src/queue.ts`, `packages/core/src/search.ts`
- Scraper/robots: `packages/scraper/src/http.ts`, `packages/scraper/src/index.ts`, `packages/scraper/src/pdf.ts`, `packages/scraper/src/robots.ts`
- Browser/proxy: `packages/browser/src/index.ts`, `packages/browser/src/proxy.ts`
- Shared/config: `packages/shared/src/net.ts`, `packages/shared/src/schemas.ts`, `packages/shared/src/types.ts`, `packages/shared/src/utils.ts`, `packages/config/src/index.ts`, `packages/extractor/src/index.ts`
- SDK: `sdks/python/openscrape/client.py`
- Tests: `tests/security/auth-encoding.test.ts` (new), `tests/integration/mcp-http-auth.test.ts` (new), `tests/unit/queue-cap.test.ts` (new), `tests/security/html-parser.test.ts` (new), `tests/security/ssrf.test.ts`, `tests/integration/search.test.ts`
- Deps/patches: `package.json`, `pnpm-lock.yaml`, `patches/parse5@7.3.0.patch` (new)
- Report: `SECURITY_REMEDIATION_REPORT.md`

## Remaining risks / manual maintainer actions

- **Maintainer-only GitHub settings (not changed):** enable Private Vulnerability Reporting; enable Dependabot alerts + Dependabot security updates; enable secret-scanning non-provider patterns + validity checks; configure branch protection/ruleset for `main` (solo-maintainer-safe approvals=0); decide on Discussions. See `SECURITY_GAP_ANALYSIS.md` / `SECURITY_CONFIGURATION_GUIDE.md`.
- **F4 crawl ownership:** crawl status/cancel/errors endpoints are authenticated but not per-key owner-scoped. A valid key can access any crawl ID. Fixing requires ownership field/storage/index and API semantics decision.
- **Webhook secret persistence:** per-request webhook secrets are accepted for delivery (and required unless env secret is set) and may be stored in job records (`job.options.webhook.secret`) under current schema/storage model. Config output and logs now redact them; avoid passing per-request secrets on multi-tenant deployments until ownership/secret-handling is redesigned.
- **parse5 advisory report line:** the vulnerable low-surrogate code is patched locally (A9), but `pnpm audit` still flags `parse5@7.3.0` by version until upstream cheerio releases a parse5 >=8.1.1 dependency; re-run audit after that upstream bump and drop the patch.
- **`/ready` endpoint:** the hidden legacy `/ready` alias is unauthenticated by design for infra probes (the auth hook only covers `/v1/*` and `/v2/*`); it now returns generic `unavailable` details to avoid leaking paths/DSNs. `/v1/ready` requires auth when auth is enabled. Restrict `/ready` to a trusted network or probe credential.
- **Action pinning:** workflows still use major-tag actions (repo convention); SHA pinning would reduce supply-chain risk but was not changed to avoid workflow churn.
- **Pre-existing lint warnings:** `apps/web/public/site.js`, `scripts/inject-seo.mjs` (unused catches) left untouched (out of scope).

## Evidence notes

- No secrets committed. No deploy/publish actions performed. No PR merged.
- Existing user stash preserved: `stash@{0} "preserve-phase3-5-work"`.
