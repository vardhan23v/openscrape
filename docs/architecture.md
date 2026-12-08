# Architecture

OpenScrape is a pnpm + TypeScript monorepo. Each package has a single responsibility and builds to ESM with type declarations.

```
Client (REST / MCP / CLI / SDK)
            │
            ▼
┌───────────────────────────────┐
│  apps/api   apps/mcp-server   │   transport + validation + auth
└───────────────┬───────────────┘
                ▼
┌───────────────────────────────┐
│         packages/core         │   orchestration, jobs, caching, search
└──┬────────┬─────────┬─────────┘
   │        │         │
   ▼        ▼         ▼
scraper   crawler   extractor      capabilities
   │        │         │
   ▼        ▼         ▼
browser   storage   shared/config  infrastructure
```

## Packages

### `packages/shared`

The source of truth for public contracts:

- TypeScript request/result types (`types.ts`).
- Zod schemas and defaults used by API, MCP, CLI and SDK (`schemas.ts`).
- Error types and HTTP status mapping (`errors.ts`).
- URL normalization, filtering and categorization (`url.ts`).
- SSRF validation, private-IP classification, DNS-pinned lookup (`net.ts`).
- Retry, semaphore, per-domain limiter, TTL cache, truncation, chunking, untrusted-content wrappers (`utils.ts`).

Every input is validated at the edge with Zod. Defaults are applied centrally so REST, MCP and SDK behavior match.

### `packages/config`

Loads `.env` and `OPENSCRAPE_*` variables, validates cross-field constraints (for example, `postgres` requires a database URL), and creates a pino logger with secret redaction. `redactedConfig()` is used for diagnostics.

### `packages/browser`

A lazy Playwright Chromium manager:

- One browser process, isolated context per request, semaphore-bound concurrency.
- Per-request route guards: blocks private hosts, metadata IPs, unsafe protocols, ad hosts and optional private network access unless explicitly allowlisted.
- Actions: click, type, press, select, hover, scroll, wait.
- Locale, viewport, mobile, scroll-to-bottom, full-page or viewport screenshots.
- Lazy launch and clear errors when Chromium is missing.

### `packages/scraper`

The core page-fetching pipeline:

1. Optional robots.txt check.
2. SSRF-safe HTTP fetch with manual redirect handling. Every hop is re-validated.
3. Detect whether the page needs JavaScript.
4. Automatically fall back to Playwright when needed (or when requested).
5. Extract content with Readability + Cheerio, convert to Markdown with Turndown + GFM.
6. Extract metadata, headings, links, images, JSON-LD and tables.
7. Assemble full/clean/compact/structured output, truncation metadata, chunks and token estimates.

The HTTP client enforces allowed content types, byte limits, redirect limits, header-injection checks and a guarded DNS lookup.

### `packages/crawler`

- `crawlSite`: bounded BFS with depth, page limit, same-domain/subdomain rules, path filters, per-domain delay and concurrency, retries, cancellation and progress callbacks.
- `discoverSitemapEntries`: robots.txt sitemap directives, common sitemap locations, sitemap-index traversal, lastmod preservation and deduplication.
- `mapSite`: seed links + sitemaps + limited link-layer discovery, categorized URLs and search filtering.

### `packages/extractor`

Three extraction strategies:

- **JSON-LD:** flattens schema.org data and maps it to requested JSON Schema properties.
- **Heuristic:** meta tags, labels, tables, headings and common page fields.
- **LLM:** OpenAI-compatible chat completions or Ollama; content is wrapped in untrusted-content markers and returned JSON is validated with Ajv.

`mode: auto` prefers the LLM when configured and falls back to deterministic extraction on failure.

### `packages/storage`

`StorageAdapter` implementations:

- `MemoryStorage` for tests and ephemeral deployments.
- `SqliteStorage` using Node's built-in `node:sqlite` (no native build step).
- `PostgresStorage` using `pg`.

Crawl jobs are stored as JSON documents with status/updated indexes; the cache table supports TTL entries.

### `packages/core`

`OpenScrapeEngine` coordinates every capability:

- Request parsing and shared caching.
- Scrape, crawl, map, search, extract, links, browser actions and screenshots.
- Crawl job lifecycle: create → enqueue → run → persist pages/progress → complete/cancel/fail.
- Cancellation via in-memory controllers plus cross-process polling of persisted `cancelRequested`.
- Search provider abstraction.
- Optional BullMQ/ioredis queue; in-process semaphore queue by default.
- Health/capability reporting.

### Apps

- **API:** Fastify with CORS, rate limiting, API keys, error envelope, Swagger UI and generated OpenAPI 3.1.
- **MCP server:** `McpServer` with nineteen tools (native names plus Firecrawl-compatible aliases), stdio and Streamable HTTP transports, session management and static Bearer auth.
- **CLI:** Commander commands that call the TypeScript SDK.

## Data flow: scrape

```
POST /v1/scrape
  → Zod parse + defaults
  → engine cache lookup
  → robots.txt check
  → SafeHttpClient.fetchPage
      → validateUrlForFetch (initial + redirects)
      → DNS-pinned guarded lookup
      → byte/time limits
  → needsBrowserRendering?
      → BrowserManager.render (route guards)
  → extractHtml
  → mode/format/truncation/chunk assembly
  → cache write
  → response envelope
```

## Crawl lifecycle

```
POST /v1/crawl        → job record(status=queued) → queue.enqueue
queue worker          → status=running → crawlSite
crawlSite             → scrapePage per URL, progress events
onPage                → append page + persist (serialized writes)
onProgress            → throttled persist (~500ms)
finish                → status=completed|cancelled|failed
GET /v1/crawl/:id     → summary + paginated pages
POST .../cancel       → cancelRequested=true + abort controller
```

## Build and test

- `tsup` builds each package to ESM with declarations.
- Root `tsconfig.json` maps `@openscrape/*` to source for typechecking and tests.
- Vitest runs against local fixtures; browser tests use installed Chromium.
