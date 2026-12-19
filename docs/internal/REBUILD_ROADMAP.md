# Rebuild Roadmap

**Branch:** `rebuild/production-v2`
**Base:** `99ead0b` (hardened baseline; `main` remains untouched)
**Rule:** small reviewable commits; no force-push; no rewrite of working,
tests-backed modules; every feature lands with tests and synchronized docs.

**Status legend:** ✅ done · 🚧 in progress · ⏳ planned · 🧪 needs execution
proof · ⛔ blocked in current environment

---

## Guiding constraints

1. Core scrape/crawl/map/search must work with no paid keys.
2. Firecrawl compatibility is an **adapter**, evaluated honestly against
   `FIRECRAWL_PARITY_MATRIX.md`.
3. Security controls are not relaxed to improve scrape success.
4. No feature is “done” without an executed test.
5. Public contracts change only with a migration path and SDK updates.

---

## Phase 1 — Audit and design ✅

**Goal:** replace assumptions with evidence.

Deliverables:

- ✅ `AUDIT_REPORT.md` — inventory, executed baseline, severity-ranked findings.
- ✅ `FIRECRAWL_PARITY_MATRIX.md` — capability-by-capability, self-host vs
  Cloud vs provider-dependent.
- ✅ `ARCHITECTURE.md` — current and target topology, contracts, extension guide.
- ✅ `SECURITY_REVIEW.md` — threat model, controls, residual risk, deployment
  checklist.
- ✅ `REBUILD_ROADMAP.md` — this document.

**Exit criteria:** every claim traceable to source or a command; Firecrawl
parity scoped honestly. **Met.**

---

## Phase 2 — Foundation and provider seams 🚧

**Goal:** make the system extensible without touching transport code.

Work items:

- [x] Add `ProviderDescriptor` and registries for browser/search/LLM/storage/
      queue; keep existing config behavior as defaults. (Phase 2:
      `packages/core/src/providers/` — instance-scoped registry, lazy
      factories, deterministic selection, config validation; built-ins
      wrap existing components; storage/queue interface-only.)
- [x] Add a normalized `Document` projection used by scrape/crawl/search.
      (Phase 2: `packages/core/src/document/` — adapters project
      ScrapeResult/CrawlPage without inventing fields; legacy shapes
      preserved via identity adapter.)
- [x] Add a `TaskOrchestrator` seam around engine operations (thin wrapper; no
      behavior change). (Phase 2: `packages/core/src/orchestration/` —
      validate → select → execute → normalize over `scrapeRequest`.)
- [x] Fix `test:unit` layout: `tests/unit` now covers schema defaults, URL
      normalization and stable hashing. The script is meaningful.
- [x] Add contract tests asserting REST, MCP and SDKs expose the same capability
      set. (Phase 2: `tests/contracts/document-contracts.test.ts` — registry,
      Document, orchestrator, capabilities stability; full REST/MCP parity
      enumeration remains tracked below.)
- [x] Add config validation tests for every new provider key. (Registry
      configure/duplicate/unknown coverage in `tests/unit/provider-registry.test.ts`.)

**Exit criteria:** adding a provider requires one registration + one test, no
switch edits; `pnpm test:unit` is meaningful.

---

## Phase 3 — Core engine hardening ⏳

**Goal:** raise document quality and format coverage without an LLM.

Work items:

- [ ] Deterministic formats: `rawHtml`, `rawBase64`, `images`, `links`,
      `summary` (extractive, non-LLM by default; LLM summary optional).
- [ ] Explicit `truncated`/`omitted` reporting per format.
- [ ] Cache key includes every format-affecting input.
- [ ] Improve boilerplate removal with evidence-based heuristics and regression
      fixtures (do not over-remove).
- [ ] Table preservation tests (GFM) and code-block fidelity tests.
- [ ] PDF: page selection, clearer limits, malformed-file tests.
- [ ] PII redaction option (deterministic patterns; documented limits).
- [ ] Prompt-injection **flagging** (heuristic) without pretending to solve it.

**Exit criteria:** each new format has tests for content, size caps and
sanitization; no silent truncation.

---

## Phase 4 — Crawl infrastructure ⏳

**Goal:** survive failure and scale beyond one process.

Work items:

- [ ] PostgreSQL queue backend implementing `JobRunner` (parity with Redis).
- [ ] Shared frontier with leases and dedupe for multi-worker crawls.
- [ ] Dead-letter handling and per-job attempt accounting.
- [ ] Graceful drain on shutdown; resume semantics documented.
- [ ] Optional incremental crawl (ETag/Last-Modified, content hash skip).
- [ ] Crawl `errors` model split into `errors` and `robotsBlocked`.
- [ ] Expose crawl `sitemap` as `include|skip|only`.
- [ ] Add `regexOnFullURL`, validated RE2-safe path patterns.

**Exit criteria:** kill -9 a worker mid-crawl; another worker resumes or fails
cleanly; no lost or duplicated pages beyond documented at-least-once semantics.

---

## Phase 5 — Universal interfaces 🚧

**Goal:** every agent can integrate, and Firecrawl clients can migrate.

Work items:

- [x] `GET /v1/version`, `/v1/ready`, `/v1/capabilities`.
- [x] `GET /v1/crawl/:id/errors`, `GET /v1/crawl/:id/status`,
      `DELETE /v1/crawl/:id`.
- [x] SDK + Python client updates for every new endpoint.
- [x] MCP: `batch_scrape`, `get_crawl_errors`, `get_capabilities` and
      `firecrawl_*` aliases (`take_screenshot` already existed).
- [ ] MCP contract tests with independent clients; document tested clients.
- [x] `/v2` adapter: scrape, crawl, crawl status, crawl errors, map, search.
      Pure mappers; `/v1` unchanged. Asynchronous `/v2/batch/scrape` returns
      an explicit 501 with a pointer to the synchronous `/v1/batch/scrape`.
- [ ] Document exact compatibility boundaries and non-parity explicitly
      (partly covered in `FIRECRAWL_PARITY_MATRIX.md`).

**Progress (latest `rebuild/production-v2` commit `a97a16d`):** system
endpoints, crawl error/status/delete aliases, batch scrape across REST/MCP/CLI/
SDKs, readiness checks, Firecrawl-shaped `/v2` adapter, MCP aliases,
crawl webhooks, change tracking, real unit suite. Verified with
`pnpm typecheck`, `pnpm lint`, `pnpm test` (149 passed, 3 skipped) and
`pnpm test:python` (8 passed).

**Exit criteria:** a Firecrawl-shaped request works through `/v2` for supported
fields; unknown/unsupported fields return a clear, documented response rather
than being silently ignored.

---

## Phase 6 — Advanced features 🚧

**Goal:** close the highest-value product gaps.

Work items:

- [x] Batch scrape: bounded concurrency, per-item results and partial failure
      (idempotency key still pending).
- [x] Search `scrapeOptions`: scrapes top N results (bounded by `scrapeLimit`).
- [ ] Optional search `question`/`highlights` when an LLM is configured.
- [ ] Search `sources` (web/news/images where provider allows), domain filters,
      `tbs` passthrough.
- [x] Crawl webhooks: `crawl.started`, `crawl.page`, `crawl.completed`,
      HMAC-SHA256 signature, retries with backoff, delivery logs recorded on
      the job and exposed through the status endpoint.
- [x] Change tracking: content hash + snapshot diff (text; deterministic diff, no LLM judgement).
- [ ] Schedules/monitors: cron or interval, diff against last snapshot, webhook
      notification. Start narrow (scrape target) and expand.
- [ ] Branding extraction (deterministic CSS/meta analysis).
- [ ] Product extraction from JSON-LD/microdata (deterministic; no external
      service required).

**Exit criteria:** webhook delivery is signed and retried; batch partial failure
is represented, never collapsed into success.

---

## Phase 7 — Security, reliability and performance ⏳

**Goal:** prove the non-functional claims.

Work items:

- [x] Fuzz/property tests for URL parsing, private-range classification and request validation.
- [ ] Load/soak tests: queue backpressure, memory under repeated crawls.
- [ ] Security regression suite expanded for `/v2`, batch, webhooks.
- [ ] OpenTelemetry traces and Prometheus metrics.
- [x] `/v1/ready` checks storage and queue, not just process liveness.
- [ ] Benchmark harness: local fixtures, reproducible, documents method and
      hardware; **no comparison claims without a run**.
- [ ] Optional Firecrawl comparison harness, gated behind an explicit API key
      and documented as manual/opt-in (never required for CI).

**Exit criteria:** published numbers include method, dataset, hardware, dates,
and raw output; no fabricated or extrapolated results.

---

## Phase 8 — Release readiness ⏳ / 🧪

**Goal:** ship a deployment someone else can trust.

Work items:

- [ ] Execute Docker build and `docker compose up` on a Docker-capable host;
      record smoke output.
- [ ] Execute CI on Node 22/24 (and macOS job where configured).
- [ ] Pin image digests; generate SBOM; document supply chain.
- [ ] Version and publish TypeScript and Python packages (or document local
      install).
- [ ] Complete docs: API, MCP, CLI, SDKs, self-hosting, security, migration.
- [ ] Update `CHANGELOG.md` and tag a release.
- [ ] Write the final phase report with tests run and residual gaps.

**Exit criteria:** every acceptance criterion in §9 is evidenced. Docker/CI
items remain 🧪 until executed.

---

## Phase 9 — Deployment verification

| Item | Status |
| --- | --- |
| `pnpm typecheck` | ✅ exit 0 |
| `pnpm lint` | ✅ exit 0 |
| `pnpm test` | ✅ 149 passed, 3 skipped |
| `pnpm build` | ✅ previously verified |
| `pnpm smoke` | ✅ previously 8/8 |
| `pnpm test:python` | ✅ previously 6 passed |
| `pnpm audit --audit-level=high` | ✅ previously clean |
| PostgreSQL/Redis opt-in | ✅ previously 8 passed |
| Docker/Compose | 🧪 not executable here |
| GitHub Actions | 🧪 not executable here |
| Node 22 local run | 🧪 not executable here (local Node 26) |

---

## Acceptance criteria (from the mission)

| # | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Self-host without a paid API key | ✅ | Default config, local suite, no required paid provider |
| 2 | Scrape static + JS sites | ✅ | scraper/quality/browser tests |
| 3 | Crawl and map reliably | ✅ | crawler/map/recovery/cancel tests |
| 4 | Clean Markdown + structured JSON | ✅ | scraper + extractor tests |
| 5 | REST, MCP, CLI, TS, Python | ✅ | api/mcp/cli/sdk/python suites |
| 6 | Independent agent integration | 🟡 | MCP tested; external clients documented, not all executed |
| 7 | Configurable search/LLM/storage | 🟡 | search/LLM/storage implemented; registries pending |
| 8 | Survive restarts and failed jobs | ✅ | restart/recovery tests |
| 9 | Comprehensive security | 🟡/✅ | SSRF/browser/errors/prompt-injection tests; fuzzing pending |
| 10 | Reproducible Docker deployment | 🧪 | Dockerfile/Compose present, unexecuted here |
| 11 | Honest reproducible benchmarks | 🟡 | local fixture benchmark; no comparison run |
| 12 | No Firecrawl/hosted API dependency | ✅ | independent implementation |

---

## Commit plan (small, reviewable)

1. `docs: add rebuild audit, parity matrix, architecture, security and roadmap`
2. `feat(api): add version, readiness and capabilities endpoints`
3. `feat(api): add crawl errors/status/delete endpoints`
4. `feat(api): add batch scrape with bounded concurrency`
5. `feat(search): support scrapeOptions for search results`
6. `feat(mcp): add batch scrape, screenshot and capabilities tools`
7. `feat(api): add Firecrawl-compatible /v2 adapter`
8. `feat(crawl): signed webhooks with retry and delivery log`
9. `feat(core): add document projection and provider registries`
10. `test: add contract, fuzz and load coverage; docs: sync`

Each commit must pass `pnpm typecheck`, `pnpm lint`, `pnpm test` (and
`pnpm smoke` when it touches built artifacts).

---

## Risk register

| Risk | Mitigation |
| --- | --- |
| `/v2` adapter drifts from `/v1` | Pure mappers + shared contract tests |
| Webhook SSRF (user-supplied URL) | Apply the same URL policy to webhook targets; allowlist option |
| Batch scrape resource spike | Bounded concurrency, per-item timeout, global cap |
| Provider registries increase config surface | Validation + capability endpoint + docs |
| Docker/CI claims outrun proof | 🧪 status until executed; no release claim |
| Node version skew | Pin and verify on CI major before release |

---

## Out of scope (explicit)

- CAPTCHA bypass, anti-bot evasion, logged-in scraping of third-party accounts.
- Reimplementing Firecrawl’s hosted data marketplace (Alexandria).
- Managed multi-tenant billing/quotas.
- Copying AGPL source. Compatibility is achieved through independent
  implementations of public API shapes and behavior.

---

## Website build (from the master engineering prompt)

**Branch:** `website/design-build`
**Deliverables added so far:**

- Phase 0 — `WEBSITE_DESIGN_RESEARCH.md` (skill intake attempted; not verifiable here).
- Phase 2/3 — design tokens, favicon, static page shell (home, features, how-it-works, architecture, security, roadmap, docs, playground, 404).
- Serving fix + directory index support (`scripts/serve-web.ts`, `pnpm dev:web`).
- Phase 3 content — getting-started and self-hosting pages.

**Status:** in progress. Remaining: full homepage polish, docs page population,
playground implementation, visual quality audit, final testing and deliverables.

**Acceptance:** static site serves all routes with expected status codes;
design tokens and content match verified claims; no fake live playground requests.
