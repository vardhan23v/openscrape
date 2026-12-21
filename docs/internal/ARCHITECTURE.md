# OpenScrape Architecture

**Status:** current implementation plus the target design it is converging on.
Every “current” statement is backed by source paths; “target” statements are
design commitments tracked in `REBUILD_ROADMAP.md`.

---

## 1. Design principles

1. **One engine, many transports.** REST, MCP, CLI and both SDKs call the same
   orchestration layer. No transport re-implements scraping behavior.
2. **Capabilities are modular and provider-backed.** Browser, search, LLM,
   storage and queue are interfaces with multiple adapters.
3. **Security is a property of the fetch path, not a middleware afterthought.**
   Every outbound request, redirect and browser connection is validated.
4. **Core scraping works with zero paid keys.** HTTP + Playwright + deterministic
   extraction are the default path.
5. **Honest capability reporting.** Unavailable providers are reported as
   unavailable, never simulated.
6. **Fail visible.** Truncation, fallbacks, skipped pages, robots blocks and
   provider degradation emit warnings or typed errors.
7. **Compatibility is an adapter, not a fork.** A Firecrawl-compatible surface
   maps onto OpenScrape’s internal contracts.

---

## 2. Target topology

```text
                       AI AGENTS / DEVELOPERS
                                │
        ┌───────────────────────┼────────────────────────┐
        │                       │                        │
      MCP                    REST API                  CLI
   (stdio/HTTP)          (v1 + optional v2)        (commander)
        │                       │                        │
        └───────────────────────┼────────────────────────┘
                                │
                       REQUEST NORMALIZER
                (Zod schemas → internal request types)
                                │
                        TASK ORCHESTRATOR
             (engine: scrape / crawl / map / search / extract)
                                │
        ┌───────────────────────┼────────────────────────┐
        │                       │                        │
     SCRAPER                 CRAWLER                  SEARCH
        │                       │                        │
        └───────────────────────┼────────────────────────┘
                                │
                         BROWSER ENGINE
                  ┌─────────────┼─────────────┐
                  │             │             │
                HTTP        PLAYWRIGHT     REMOTE (future)
                  │             │             │
                  └─────────────┼─────────────┘
                                │
                       CONTENT PROCESSOR
                  ┌─────────────┼─────────────┐
                  │             │             │
              MARKDOWN      EXTRACTION      PARSING
                  │             │             │
                  └─────────────┼─────────────┘
                                │
                      NORMALIZED DOCUMENT
                                │
        ┌───────────────────────┼────────────────────────┐
        │                       │                        │
     STORAGE                  CACHE                  WEBHOOKS
 (memory/SQLite/PG)      (storage-backed TTL)      (HMAC + retry)
        │                       │                        │
        └───────────────────────┼────────────────────────┘
                                │
                        SDK / MCP RESULT
```

---

## 3. Current package map

```text
apps/api ───────────────┐
apps/mcp-server ────────┼──► packages/core ──► scraper ──► browser
apps/cli ──► packages/sdk┘         │              │
                                   │              └──► shared (net/http utils)
                                   ├──► crawler ──► shared, scraper PDF/doc fetch
                                   ├──► extractor ──► shared, LLM HTTP
                                   ├──► storage ──► memory | node:sqlite | pg
                                   └──► config ──► shared (logger types)
```

Dependency direction is enforced by package boundaries: transport → core →
capability → infrastructure. `shared` has no dependency on any other workspace
package.

### Package responsibilities

| Package | Owns | Does not own |
| --- | --- | --- |
| `shared` | Types, schemas, errors, URL/SSRF logic, retry/limit/cache helpers | I/O, transports |
| `config` | Env parsing, defaults, validation, pino logger | Feature behavior |
| `scraper` | HTTP fetch, decode, PDF text, HTML→Markdown, browser fallback | Job lifecycle, persistence |
| `browser` | Playwright pool, contexts, blocking, actions, screenshots, CONNECT proxy | Crawl scheduling |
| `crawler` | Frontier, limits, filters, sitemap, map, robots integration | Persistence, API |
| `extractor` | JSON-LD/heuristic/LLM extraction, schema validation | Fetching |
| `storage` | Job CRUD, atomic claim, cache, retention | Crawl policy |
| `core` | Orchestration, cache policy, job runner, search, recovery | Transport details |
| `sdk-typescript` | Typed REST client | Server behavior |
| `sdks/python` | Python REST client | Server behavior |
| `apps/api` | Routes, auth, CORS, rate limit, OpenAPI | Scraping internals |
| `apps/mcp-server` | MCP tools/sessions/transports | Scraping internals |
| `apps/cli` | Command surface over SDK | Scraping internals |

---

## 4. Request flows

### 4.1 Scrape

```text
POST /v1/scrape
  → Zod validate (shared/schemas)
  → engine.scrape
      → cache lookup (storage.cacheGet)
      → scraper.scrape
          → validateUrlForFetch (SSRF)
          → HTTP fetch with guarded DNS lookup + redirects
          → content-type / size / charset checks
          → PDF? → extractPdfText
          → needs browser? → Playwright render through egress proxy
          → HTML extraction (Readability, metadata, links, images, JSON-LD)
          → Markdown conversion (Turndown + GFM)
          → truncation + chunking
      → cache write
  → response envelope { success, data, requestId }
```

Key files: `packages/core/src/engine.ts` (`scrape`, `scrapeRequest`),
`packages/scraper/src/index.ts`, `packages/scraper/src/http.ts`,
`packages/scraper/src/html.ts`, `packages/shared/src/net.ts`.

### 4.2 Crawl

```text
POST /v1/crawl
  → normalize seeds (url | urls)
  → persist job (status=queued)
  → enqueue job id (local semaphore | Redis/BullMQ)
  → 202 { id, statusUrl }

worker:
  → claimCrawlJob (atomic queued→running)
  → crawlSite
      → sitemap discovery (optional)
      → BFS frontier with normalized-URL dedupe
      → scope checks (domain/subdomain/paths/depth/limit)
      → per-domain limiter + delay
      → scrapePage (shared scrape pipeline, cache optional)
      → retry with backoff
      → onPage → persist page
      → onProgress → throttled persist
  → terminal state (completed | failed | cancelled)
  → webhook events (started | page | completed) signed with HMAC-SHA256
  → startup recovery reconciles queued/running jobs
```

Cancellation is cooperative via `AbortController` plus a persisted
`cancelRequested` poll, so it works across processes.

Key files: `packages/core/src/engine.ts` (`crawl`, `processCrawlJob`),
`packages/core/src/queue.ts`, `packages/crawler/src/index.ts`,
`packages/storage/src/index.ts`.

### 4.3 Map

Map reuses the crawler’s discovery primitives but returns URLs rather than
documents. It combines sitemap entries, `robots.txt` sitemap directives and
HTML links, then applies filters and de-duplication.

Key file: `packages/crawler/src/map.ts`.

### 4.4 Search

```text
POST /v1/search
  → provider select (request.provider | config.search.provider)
  → provider adapter (DDG | SearXNG | Brave | Tavily | mock)
  → on failure: warn + fallback to DuckDuckGo for paid providers
  → normalize results, dedupe by normalized URL
```

Target: `scrapeOptions` applied to top N results, returning a document per
result; `sources`, domain filters and time filters where the provider supports
them.

Key file: `packages/core/src/search.ts`.

### 4.5 Extract

Fetch pages through the scrape pipeline, then run:
`deterministic (JSON-LD → heuristics)`; if an LLM is configured and needed, run
the provider with schema validation, repair/retry, and deterministic fallback.
Every output is validated against the requested JSON Schema and carries
warnings.

Key file: `packages/extractor/src/index.ts`.

### 4.6 Firecrawl-compatible `/v2` adapter

`apps/api/src/v2.ts` is a pure mapper between Firecrawl-shaped requests and
the same engine calls used by `/v1`. It covers scrape, crawl lifecycle (create,
status, errors, delete), map and search. Unsupported fields are surfaced in a
`warning` string; asynchronous v2 batch scrape returns an explicit 501. The
adapter shares authentication, rate limiting, validation and the SSRF-safe
fetch path.

---

## 5. Normalized data contracts

The public contracts live in `packages/shared/src/types.ts` and are the single
source of truth for API, MCP, CLI and SDKs.

| Type | Role |
| --- | --- |
| `ScrapeRequest` / `ScrapeResult` | Single-page document + metadata |
| `CrawlRequest` / `CrawlJob` / `CrawlStatusResult` | Async crawl state |
| `CrawlPage` / `CrawlProgress` | Per-page and aggregate crawl data |
| `MapRequest` / `MapResult` / `MappedUrl` | URL discovery |
| `SearchRequest` / `SearchResult` | Provider metadata |
| `ExtractRequest` / `ExtractResult` | Schema-guided extraction |
| `HealthResult` | Honest capability snapshot |
| `ApiSuccess<T>` / `ApiErrorBody` | Transport envelopes |

**Phase 2 addition (implemented):** `Document` in
`packages/core/src/document/` is the common projection of scrape results
and crawl pages (adapters only — legacy shapes preserved). See
`docs/providers.md` for the provider registry, Document schema, and the
`TaskOrchestrator` seam.

---

## 6. Provider system

### Current

- **Browser:** enabled/disabled via config; Playwright only.
- **Search:** switch over `duckduckgo | searxng | tavily | brave | mock`.
- **LLM:** `none | openai | ollama` via an OpenAI-compatible HTTP client.
- **Storage:** interface with memory, SQLite and PostgreSQL adapters.
- **Queue:** `JobRunner` interface with local semaphore and Redis/BullMQ.

### Target

```ts
interface ProviderDescriptor {
  id: string;
  kind: "browser" | "search" | "llm" | "storage" | "queue";
  available: boolean;
  requires: string[];        // env vars or services
  capabilities: string[];    // e.g. ["js-rendering", "screenshots"]
}

registerSearchProvider(id, factory);
registerLlmProvider(id, factory);
registerStorageProvider(id, factory);
registerQueueProvider(id, factory);
```

Selection order: explicit request → environment → first available default.
`/v1/capabilities` reports the resolved graph. Paid providers are always
optional; absence degrades a capability, never the core.

---

## 7. Storage and queue model

### Storage schema (portable across adapters)

- `crawl_jobs`: id, status, seeds, options (JSON), progress (JSON), pages
  (JSON), errors (JSON), timestamps, cancel flag, error.
- `cache`: key, value, expires_at.
- Atomic claim: `UPDATE … SET status='running' WHERE id=? AND status='queued'`
  (SQL adapters) / equivalent lock in memory.
- Retention: oldest terminal jobs pruned beyond `maxCrawlJobs`.

### Queue

| Backend | Guarantee | Use |
| --- | --- | --- |
| `local` | In-process semaphore; lost on crash, recovered on restart | Dev, single node |
| `redis` | BullMQ job dedupe + retries; cross-process consumption | Multi-node |

**Known limitation:** the crawl *frontier* is per process. Distributed workers
claim separate jobs, not shards of one job. A shared frontier with leases is a
Phase 4 target.

---

## 8. Security architecture

See `SECURITY_REVIEW.md` for the threat model. Architecturally:

- All HTTP egress goes through `validateUrlForFetch` + `createGuardedLookup`.
- All redirects revalidate.
- Browser egress goes through a local CONNECT proxy that applies the same
  policy, so `page.goto` cannot bypass HTTP-layer checks.
- Webhook targets are validated by the same policy, do not follow redirects,
  and require an HMAC secret.
- Request bodies are size-limited; responses are byte-capped and
  decompression-capped.
- Auth is constant-time compared; non-loopback unauthenticated startup is
  refused unless explicitly opted in.
- MCP HTTP enforces Host/Origin allowlists to reduce DNS-rebinding/CSRF risk.
- Scraped content is always marked untrusted.

---

## 9. Observability

**Current:** structured pino logs with request IDs, job IDs and provider
context; health endpoint.

**Target:** OpenTelemetry traces (request → job → page → fetch), Prometheus
metrics (jobs, pages, fetch latency, queue depth, provider failures), audit
events for auth and configuration changes, and `/v1/ready` that checks storage
and queue connectivity rather than only process liveness.

---

## 10. Extension guide

### Add a search provider

1. Implement an adapter returning `SearchResultItem[]`.
2. Register it in the provider registry (target) or the switch (current).
3. Add config keys and `.env.example`.
4. Add a contract test with a mock HTTP server.
5. Document it in `docs/configuration.md` and the parity matrix.

### Add a storage backend

1. Implement `StorageAdapter`.
2. Add a migration/bootstrap step.
3. Pass the shared adapter contract tests (CRUD, atomic claim, retention,
   cache TTL).
4. Add it to config validation and CI services.

### Add an output format

1. Extend `OutputFormatSchema` and `ScrapeResult`.
2. Implement extraction in `scraper/html.ts` or the content processor.
3. Add to cache key inputs.
4. Add tests for presence, truncation and sanitization.
5. Update REST/MCP/CLI/SDK docs and the OpenAPI schema.

### Add a Firecrawl-compatible route

1. Write a pure mapper: Firecrawl request → internal request; internal result →
   Firecrawl response.
2. Mount it under `/v2` without changing `/v1`.
3. Test shape compatibility with fixtures; never claim behavioral parity that
   tests do not cover.

---

## 11. Architectural decisions and trade-offs

| Decision | Rationale | Trade-off |
| --- | --- | --- |
| TypeScript monorepo, ESM | Shared contracts, one toolchain | Build step required for consumers |
| Fastify | Schema-first, fast, plugin ecosystem | Smaller ecosystem than Express |
| Playwright | Reliable Chromium control, actions, screenshots | Image size; browser memory |
| `node:sqlite` | Zero external dependency default | Node version sensitivity |
| Interface-based storage/queue | Testability and portability | More adapter code |
| Static API keys | Simple, auditable self-host default | No OAuth/tenancy yet |
| In-place extension | Preserve verified security/lifecycle work | Some legacy naming remains |

---

## 12. What “production-grade” means here

A deployment is production-grade only when **all** of the following are true,
and each must be evidenced, not asserted:

1. Auth enabled, TLS terminated, non-loopback bind explicit.
2. Durable storage (PostgreSQL) and durable queue configured.
3. Retention, backups and restore tested.
4. Rate limits and egress policy reviewed for the deployment network.
5. Metrics, alerts and log retention configured.
6. Node version pinned to the CI-verified major.
7. Docker/Compose built and smoke-tested on the target platform.
8. Security tests and SSRF policy re-run against the deployed configuration.
