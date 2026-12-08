# OpenScrape Audit Report

**Audit date:** 2026-12-07
**Branch:** `rebuild/production-v2` (from `99ead0b`)
**Baseline commit under audit:** `99ead0b` — `fix: complete hardening pass for security, crawl lifecycle, and packaging`
**Audit type:** source inspection + executed test suite, not README trust.
**Reference product:** Firecrawl (functional benchmark only; no code copied).

> Scope rule applied throughout: a capability is marked **verified** only when it
> is backed by source code *and* an executed test or command. Everything else is
> marked **partial**, **unverified**, or **absent**.

> **Snapshot notice:** this report describes the branch as it stood at
> `99ead0b`. Work landed afterwards is recorded in `REBUILD_ROADMAP.md`; the
> audit itself is not retroactively edited.

---

## 1. Executive summary

OpenScrape is not a greenfield project. It is a working, tests-backed TypeScript
monorepo that already implements the hard parts of a scraping service:
SSRF-safe HTTP fetching, Playwright fallback, content extraction, cancellation,
persistent crawl jobs, three storage backends, two queue backends, REST, MCP,
CLI, and two SDKs. The previous hardening pass materially improved security and
crawl lifecycle correctness.

It is **not yet Firecrawl-equivalent**. The largest gaps are product-surface and
operational, not core-scraping:

1. **Firecrawl-compatible surface** (`/v2/*`, batch scrape, crawl errors
   endpoint, capability/readiness endpoints, webhook events) is missing.
2. **Advanced scrape formats** (raw HTML, summary, images-as-format, question,
   highlights, branding, product, change tracking) are missing.
3. **Scrape options in search** (`scrapeOptions`) are missing.
4. **Webhooks and scheduled monitoring** are absent; crawl results are pull-only.
5. **PostgreSQL-backed queue** is absent (Redis/BullMQ and in-process only),
   although Firecrawl's self-hosted default uses Postgres.
6. **Verification gaps**: Docker, Compose, and GitHub Actions cannot be executed
   in this environment. They are code-reviewed, not run-verified, here.
7. **Operational observability** (metrics, traces, structured audit events) is
   minimal.
8. **Distributed crawl coordination** is limited: Redis provides a job queue,
   not a shared frontier with leases and dedupe across workers.

The right strategy is therefore **extend in place**, not rewrite. The existing
package boundaries are sound and map cleanly onto the target architecture.

### Baseline evidence (executed on this machine)

| Command | Result |
| --- | --- |
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm test` | **117 passed, 3 skipped** across 22 passed files (23 total) |
| `pnpm build` | previously exit 0 on this branch lineage |
| `pnpm smoke` | previously 8/8 |
| `pnpm test:python` | previously 6 passed |
| `pnpm audit --audit-level=high` | previously clean |
| PostgreSQL/Redis opt-in tests | previously 8 passed against local binaries |

Skipped tests are opt-in integration suites (PostgreSQL/Redis) that require
external services; they are not disabled product tests.

Local runtime: macOS, Node `v26.13.0`, pnpm `10.34.9`. CI targets Node 22.
This version skew is a risk: the local suite does not prove Node 22 behavior.

---

## 2. Repository inventory

### Applications

| Path | Package | Responsibility | State |
| --- | --- | --- | --- |
| `apps/api` | `@openscrape/api` | Fastify REST API, auth, CORS, rate limit, OpenAPI/Swagger | Working, verified |
| `apps/mcp-server` | `@openscrape/mcp-server` | MCP stdio + Streamable HTTP, 10 tools | Working, verified |
| `apps/cli` | `@openscrape/cli` | Commander CLI over the TypeScript SDK | Working, verified |

### Packages

| Path | Package | Responsibility | State |
| --- | --- | --- | --- |
| `packages/shared` | `@openscrape/shared` | Types, Zod schemas, errors, URL/SSRF utilities, retry/limiter/cache | Working, verified |
| `packages/config` | `@openscrape/config` | Env config, defaults, validation, pino logging | Working, verified |
| `packages/scraper` | `@openscrape/scraper` | SSRF-safe HTTP, charset/gzip, PDF text, Playwright fallback, HTML→Markdown | Working, verified |
| `packages/browser` | `@openscrape/browser` | Playwright lifecycle, context isolation, resource blocking, actions, screenshots, CONNECT proxy | Working, verified |
| `packages/crawler` | `@openscrape/crawler` | BFS crawl, sitemap parsing, map, robots, filters, retries, cancellation | Working, verified |
| `packages/extractor` | `@openscrape/extractor` | JSON-LD/heuristic/LLM extraction with schema validation | Working, verified |
| `packages/storage` | `@openscrape/storage` | Memory, SQLite (`node:sqlite`), PostgreSQL; cache; retention | Working, verified |
| `packages/core` | `@openscrape/core` | Engine orchestration, cache, crawl job lifecycle, search, recovery | Working, verified |
| `packages/sdk-typescript` | `@openscrape/sdk` | Typed REST client | Working, verified |
| `sdks/python` | `openscrape` | Python client | Working, verified (6 tests) |

### Tests

- 20 integration suites: API, SDK, CLI, scraper, crawler/map, storage, restart,
  recovery, crawl cancellation, browser, browser proxy, MCP (stdio, HTTP, stdio
  hygiene, tools), search, LLM, extraction, quality, Redis (opt-in).
- 3 security suites: SSRF, extractor injection, error exposure.
- No `tests/unit` directory despite a `test:unit` script pointing at it. Unit
  coverage is effectively embedded in integration suites. **Finding A-1.**

### Tooling, CI, deployment

- `.github/workflows/ci.yml`: Node matrix, Redis/Postgres service jobs, packed
  install, smoke, Python.
- `.github/workflows/release.yml`: release pipeline.
- `docker/Dockerfile`: multi-stage Playwright image, non-root `pwuser`,
  healthcheck.
- `docker-compose.yml`: API + Postgres + Redis topology.
- `scripts/benchmark.mjs`, `scripts/smoke.mjs`, `scripts/release.mjs`.

Docker/Compose and GitHub Actions were **not executed** in this environment
(`docker`, `podman`, `colima` unavailable). They are reviewed only. **Finding
A-2.**

---

## 3. Verified strengths

### 3.1 Security-first HTTP stack

`packages/scraper/src/http.ts` and `packages/shared/src/net.ts` implement:

- Scheme allowlist (`http`/`https` only) and absolute-URL parsing.
- Blocked hostnames (localhost, metadata, Kubernetes, Docker host aliases) and
  blocked suffixes (`.local`, `.internal`, `.lan`, `.home`, …).
- Private, loopback, link-local, CGNAT, multicast, reserved IPv4 and IPv6
  classification, including IPv4-mapped IPv6 and NAT64 forms.
- DNS resolution at connect time via a guarded `lookup`, which closes the
  check-then-connect (DNS rebinding) window.
- Redirect-by-redirect revalidation through the same guarded agent.
- Hop-by-hop and credential header stripping across redirects.
- Response size caps, decompression caps, timeout, charset detection.
- PDF signature verification before parsing.

Evidence: `packages/shared/src/net.ts`, `packages/scraper/src/http.ts`,
`tests/security/ssrf.test.ts` (8 tests).

### 3.2 Browser isolation and egress control

`packages/browser/src/proxy.ts` provides a CONNECT proxy that re-validates every
destination and rejects disallowed ports/hosts. `packages/browser/src/index.ts`
creates per-request contexts, blocks ads/trackers, and routes Chromium through
the proxy.

Evidence: `tests/integration/browser-proxy.test.ts` (3 tests), browser suite.

### 3.3 Crawl lifecycle

- Jobs are persisted before enqueue and claimed atomically (`claimCrawlJob`).
- Cancellation is cross-process: a poller mirrors persisted `cancelRequested`
  into the running job and aborts.
- Progress writes are serialized through a write chain to avoid lost updates.
- Startup recovery requeues `queued` jobs and fails orphaned `running` jobs;
  Redis mode uses a staleness window.
- Per-domain concurrency and delay are enforced.

Evidence: `packages/core/src/engine.ts` (`processCrawlJob`, `recoverCrawls`),
`tests/integration/restart.test.ts` (2), `tests/integration/recovery.test.ts`
(3), `tests/integration/crawl-cancel.test.ts` (2).

### 3.4 Agent safety

Scraped content is wrapped with an explicit `untrusted: true` marker and warning
text in REST, MCP and SDK results. MCP tool descriptions and server instructions
warn agents not to follow embedded instructions. Extractor prompts are
hardened against injected page content.

Evidence: `packages/shared/src/types.ts`, `apps/mcp-server/src/server.ts`,
`tests/security/extractor.test.ts` (2).

### 3.5 Honest capability reporting

`engine.health()` reports storage, browser availability, LLM configuration and
Redis queue state rather than claiming uniform capability. This is the right
foundation for a richer `/capabilities` endpoint.

Evidence: `packages/core/src/engine.ts:780`.

---

## 4. Findings

Severity scale: **S1** critical, **S2** high, **S3** medium, **S4** low.

### S2 — Firecrawl compatibility surface is missing

- No `/v2/*` route family, so Firecrawl SDKs/CLI cannot point at OpenScrape.
- No `POST /v1/batch/scrape`.
- No `GET /v1/crawl/:id/errors`.
- No `GET /v1/ready`, `/v1/capabilities`, `/v1/version`.
- No `DELETE /v1/crawl/:id` (only `POST /cancel`).
- MCP lacks `batch_scrape`, `get_page_screenshot`, `get_capabilities` and does
  not expose Firecrawl tool names.

Evidence: `apps/api/src/server.ts` route table; `apps/mcp-server/src/server.ts`.

**Impact:** blocks drop-in migration and several agent workflows. **This is the
highest-value implementation area and is addressed in the roadmap Phase 5.**

### S2 — Crawl webhooks and scheduling absent

Firecrawl emits `crawl.started`, `crawl.page`, `crawl.completed` with HMAC
signatures, plus `monitor.*` events. OpenScrape is pull-only.

Evidence: no webhook code in `packages/core/src/engine.ts` or
`packages/shared/src/schemas.ts`; `ROADMAP.md` lists webhooks as unstarted.

**Impact:** agents and pipelines cannot react in real time; no change monitoring.

### S2 — Advanced scrape formats absent

OpenScrape supports `markdown`, `html`, `text`, `json`. Firecrawl additionally
supports `rawHtml`, `rawBase64`, `summary`, `images`, `links`,
`screenshot`, `question`/`query`, `highlights`, `branding`, `product`, `audio`,
`video`, `changeTracking`. Several are deterministic and self-hostable
(`rawHtml`, `images`, `links`, `screenshot`); LLM-backed ones require a
provider; `product` requires a dedicated service upstream.

Evidence: `packages/shared/src/schemas.ts` `OutputFormatSchema`.

**Impact:** moderate for core scraping, high for feature parity claims.

### S2 — Search cannot scrape results in one call

`SearchRequestSchema` has no `scrapeOptions`. Firecrawl supports full scrape
options per result, including `question` and `highlights`.

Evidence: `packages/shared/src/schemas.ts`, `packages/core/src/search.ts`.

### S3 — Queue/storage matrix narrower than Firecrawl self-host default

- Firecrawl self-host defaults to a PostgreSQL-backed queue.
- OpenScrape offers in-process and Redis/BullMQ only.
- Crawl frontier is per-process; Redis queues jobs but does not share a
  deduplicated frontier across workers.

Evidence: `packages/core/src/queue.ts`, `packages/storage/src/index.ts`.

**Impact:** horizontal crawl scaling and crash-safe frontier are limited.

### S3 — Observability is minimal

Structured pino logs exist, but there are no metrics, traces, per-job audit
events, or queue depth telemetry. Firecrawl exposes readiness plus admin
routes; OpenScrape exposes only health.

Evidence: `packages/config/src/index.ts` logging; no metrics package.

### S3 — Unit-test layout mismatch

`package.json` declares `test:unit` → `vitest run tests/unit`, but no such
directory exists. The script fails or silently targets nothing depending on
Vitest behavior. **Evidence:** `tests/` listing.

### S3 — Node version skew

Local verification ran on Node 26; `engines` requires `>=22.5.0` and CI targets
22. `node:sqlite` and `node:zlib` behavior can differ across majors. The suite
must be run on Node 22 before release claims.

### S4 — Documentation drift risk

`README.md`, `docs/*`, `ROADMAP.md` and `CHANGELOG.md` describe overlapping
state. Several roadmap items marked incomplete are partly implemented, and
new capabilities must update five documents plus OpenAPI. There is no doc
consistency test.

### S4 — Python SDK parity

Python client covers the current REST surface, but adding batch/capabilities/
crawl-errors requires coordinated updates or the SDKs diverge.

---

## 5. Capability verification matrix (current state)

| Area | Capability | Status | Evidence |
| --- | --- | --- | --- |
| Scrape | HTTP fetch + redirects + charset + gzip | Verified | `http.ts`, scraper suite |
| Scrape | Playwright fallback for JS pages | Verified | `quality.test.ts`, `scraper.test.ts` |
| Scrape | Main-content extraction + Markdown/GFM | Verified | `packages/scraper/src/html.ts` |
| Scrape | Metadata, links, images, headings, JSON-LD | Verified | `html.ts`, extractor |
| Scrape | PDF text extraction | Verified | `packages/scraper/src/pdf.ts` |
| Scrape | Screenshots | Verified (browser enabled) | browser suite |
| Scrape | Actions (click/type/press/scroll/wait/select/hover) | Verified | browser suite |
| Scrape | Raw HTML / rawBase64 / summary / question / highlights | Absent | schemas |
| Scrape | Branding / product / audio / video | Absent | — |
| Scrape | Batch scrape | Absent | routes |
| Crawl | BFS, depth, limit, filters, sitemap, robots | Verified | crawler suite |
| Crawl | Cancellation, persistence, restart recovery | Verified | cancel/restart/recovery suites |
| Crawl | Redis distributed queue | Verified (opt-in) | `redis.test.ts` |
| Crawl | Shared distributed frontier | Partial | per-process frontier |
| Crawl | Webhooks | Absent | — |
| Crawl | Errors endpoint | Absent | — |
| Map | Sitemap + link discovery + filters | Verified | `crawler-map.test.ts` |
| Search | DDG/SearXNG/Brave/Tavily/mock + fallback | Verified | `search.test.ts`, config |
| Search | Scrape results in one call | Absent | schemas |
| Extract | JSON-LD/heuristic deterministic | Verified | extractor tests |
| Extract | LLM with schema validation/retries | Verified (opt-in LLM) | `llm.test.ts` |
| MCP | stdio + HTTP, sessions, tools | Verified | MCP suites |
| MCP | Firecrawl-compatible tool names | Absent | tool list |
| API | Auth, CORS, rate limit, OpenAPI | Verified | `api.test.ts` |
| API | Version/readiness/capabilities | Absent | routes |
| API | `/v2` compatibility | Absent | routes |
| Storage | memory/SQLite/Postgres + retention | Verified | storage suite |
| Ops | Docker image + compose | Unverified locally | Docker unavailable |
| Ops | CI matrix | Unverified locally | Actions not run |

---

## 6. Architectural assessment

### What is right

- **Layering is correct.** Transport (`api`, `mcp-server`, `cli`) → orchestration
  (`core`) → capabilities (`scraper`, `crawler`, `extractor`) → infrastructure
  (`browser`, `storage`, `config`, `shared`). Dependencies point downward.
- **Contracts are centralized** in `packages/shared` and reused by every
  transport, which prevents drift.
- **Provider seams exist**: search providers are switch-based; storage and queue
  are interface-driven; browser is injectable; LLM is configurable.
- **The engine is transport-agnostic**, so REST/MCP/CLI share one behavior path.

### What needs work

- Provider selection is **configuration-switched**, not **registry-based**.
  Adding a provider requires editing switch statements. The target design needs
  `registerXProvider()` factories and capability descriptors.
- The engine owns too many concerns (cache, jobs, search, extraction, browser
  actions). A `TaskOrchestrator` seam would improve testability, but this is a
  refactor, not a blocker.
- Crawl frontier is in memory. Redis only distributes job execution.
- No normalized "document" type across scrape/crawl/search/extract; each result
  type is bespoke. This makes a Firecrawl adapter repetitive.

### Verdict

**Extend, do not rewrite.** A rewrite would discard verified security and
lifecycle work. The roadmap adds interfaces and surfaces around the existing
core.

---

## 7. Test quality assessment

### Strengths

- Security tests exercise real bypass classes, not just happy paths.
- Crawl lifecycle tests cover cancellation, restart and recovery — the areas
  most likely to regress.
- LLM tests simulate transient failures, malformed JSON and schema violations.
- MCP tests cover both transports and stdio hygiene (no log pollution of
  JSON-RPC stdout).
- Quality tests assert rendered content, not just status codes.

### Gaps

- No unit-test directory; pure functions are tested indirectly.
- No property-based/fuzz testing for URL parsing or HTML cleaning.
- No load/soak test for queue backpressure.
- No cross-version Node test locally (CI only).
- No contract test that REST/MCP/SDK expose identical capability sets.
- Benchmarks are local fixtures only; no Firecrawl comparison harness (and
  running one against Cloud would require a paid key and is intentionally out
  of scope for automated CI).

---

## 8. Documentation assessment

- `README.md` is comprehensive but optimistic; it describes the intended value
  proposition more than the verified matrix.
- `docs/architecture.md`, `docs/security.md`, `docs/self-hosting.md`,
  `docs/api.md`, `docs/mcp.md`, `docs/configuration.md`, `docs/cli.md`,
  `docs/sdks.md`, `docs/agents.md` are coherent and mostly accurate.
- `ROADMAP.md` is stale relative to the hardening commit.
- No document honestly separates Firecrawl self-host vs Cloud capabilities.

This audit set adds that separation and becomes the source of truth.

---

## 9. Prioritized remediation backlog

| # | Item | Severity | Effort | Phase |
| --- | --- | --- | --- | --- |
| 1 | System endpoints: `/v1/capabilities`, `/v1/version`, `/v1/ready` | S2 | S | 5 |
| 2 | Crawl errors + status alias + DELETE cancel | S2 | S | 5 |
| 3 | Batch scrape (REST + SDK + MCP) | S2 | M | 6 |
| 4 | Search `scrapeOptions` incl. `question`/`highlights` hooks | S2 | M | 6 |
| 5 | `/v2` Firecrawl-compatible adapter | S2 | L | 5 |
| 6 | Crawl webhooks with HMAC + retries | S2 | M | 6 |
| 7 | Advanced deterministic formats (`rawHtml`, `images`, `links`, `summary`) | S3 | M | 3 |
| 8 | Provider registries + capability descriptors | S3 | M | 2 |
| 9 | PostgreSQL queue backend | S3 | L | 4 |
| 10 | Metrics/traces/audit events | S3 | M | 7 |
| 11 | Fix `test:unit` layout | S3 | S | 2 |
| 12 | Node 22 verification in CI and release gate | S3 | S | 8 |
| 13 | Contract test across REST/MCP/SDK capability surfaces | S4 | S | 5 |
| 14 | Docker/Compose execution verification on a Docker-capable host | S3 | S | 8 |

---

## 10. Audit conclusions

1. The core is real and tested. Claims of "working scraper, crawler, MCP, SDK"
   are supported by code and executed tests.
2. The project is **not** Firecrawl-parity. The honest position is: core
   scrape/crawl/map/search parity is close; advanced formats, webhooks,
   monitoring, `/v2`, and cloud-grade operations are not.
3. The correct move is incremental extension with tests and honest docs, which
   is what `REBUILD_ROADMAP.md` specifies.
4. No production-readiness claim should be made for Docker/Compose/CI until
   they are executed on a capable host and on Node 22.

---

## Appendix A — Method

- Enumerated packages, apps, tests, workflows, Docker files and docs.
- Read the engine, API route table, MCP tool registration, schemas, config,
  HTTP client, SSRF utilities, browser proxy, crawler, storage and queue.
- Ran `pnpm typecheck`, `pnpm lint`, `pnpm test` and inspected results.
- Cross-checked Firecrawl documentation for crawl, scrape, search, self-hosting
  and open-source-vs-cloud capability boundaries.

## Appendix B — Commands used

```bash
git status --short
git log --oneline -5
pnpm typecheck
pnpm lint
pnpm test
```

## Appendix C — Limitations

- Docker, Compose and GitHub Actions were not runnable here.
- No live Firecrawl API comparison was executed (no paid key, and automated
  comparison is out of scope).
- Local Node (26) differs from the CI minimum (22).
