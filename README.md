# OpenScrape

[![Node.js](https://img.shields.io/badge/Node.js-22.5%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![pnpm](https://img.shields.io/badge/pnpm-10-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/)
[![Fastify](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)](https://fastify.dev/)
[![Playwright](https://img.shields.io/badge/Playwright-1.65-2EAD33?logo=playwright&logoColor=white)](https://playwright.dev/)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-6A5ACD)](https://modelcontextprotocol.io)
[![SQLite](https://img.shields.io/badge/SQLite-built--in-003B57?logo=sqlite&logoColor=white)](https://sqlite.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-optional-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-optional-DC382D?logo=redis&logoColor=white)](https://redis.io/)
[![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![Vitest](https://img.shields.io/badge/tested%20with-Vitest-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**One engine. Every agent.**

OpenScrape is an open-source, self-hostable web scraping, crawling, mapping, search and structured-extraction engine. It exposes the same capabilities over a REST API, a Model Context Protocol (MCP) server, a command-line interface (CLI), and TypeScript and Python SDKs — so the same tool works with Claude, Cursor, LangChain, OpenAI function calling, n8n, or your own code.

It needs **no paid API keys** to start: HTTP scraping, browser rendering, sitemap discovery, crawling, deterministic extraction and DuckDuckGo search work out of the box. Redis, PostgreSQL, SearXNG, Tavily, Brave and LLM extraction are optional.

### Why OpenScrape

| Feature | What it means |
| --- | --- |
| **HTTP-first, browser when needed** | Fast Undici HTTP requests with automatic Playwright fallback for JavaScript-heavy pages. |
| **Agent-native output** | Full, clean, compact and structured modes; Markdown, text, HTML and JSON; chunking, token estimates and explicit truncation metadata. |
| **MCP server built in** | Ten tools over stdio or Streamable HTTP, usable by Claude Desktop, Claude Code, Cursor and any MCP client. |
| **Security by default** | SSRF protection, private-IP and cloud-metadata blocking, DNS-rebinding mitigation, redirect re-validation, robots.txt support, size and time limits, API keys, rate limiting. |
| **Untrusted content is labelled** | Scraped pages are data, never instructions. API, MCP and SDK responses carry `untrusted: true`. |
| **Self-hostable** | SQLite by default (or memory/Postgres), optional Redis queue, Docker and docker compose included. |

> **Status:** `0.1.0`. The core is implemented and covered by an automated test suite (117 TypeScript tests plus 6 Python SDK tests; 3 TypeScript tests are opt-in database/queue tests that skip without external services). Coverage includes HTTP scraping, browser rendering, PDF text, crawling, mapping, extraction, LLM retry/timeout, API, MCP stdio + Streamable HTTP, CLI, storage, restart recovery, cancellation, search fallback and SSRF. Redis and PostgreSQL adapters are wired in, and CI runs them in service containers alongside an external packed-package install. See [Limitations](#limitations).

---

## Quick start

### Prerequisites

- **Node.js >= 22.5** (required for the built-in `node:sqlite`)
- **pnpm >= 9** (`corepack enable` is the easiest way to install it)
- Chromium for browser rendering: `pnpm playwright:install`

### 1. Clone and install

```bash
git clone https://github.com/vardhan23v/openscrape.git
cd openscrape
pnpm install
pnpm playwright:install      # downloads Chromium for browser rendering
pnpm build
```

### 2. Start the REST API

```bash
pnpm dev                      # REST API on http://localhost:3000
```

### 3. Verify it works

```bash
# Health check
curl http://localhost:3000/v1/health | jq

# Scrape a page
curl -s http://localhost:3000/v1/scrape \
  -H 'content-type: application/json' \
  -d '{"url":"https://example.com","formats":["markdown"],"includeLinks":true}' \
  | jq -r '.data.markdown'
```

API docs (Swagger UI): <http://localhost:3000/docs>  
OpenAPI JSON: <http://localhost:3000/openapi.json>

### 4. Run the MCP server

```bash
# stdio (for Claude Desktop, Claude Code, Cursor, ...)
pnpm --filter @openscrape/mcp-server start

# Streamable HTTP on port 3333
OPENSCRAPE_MCP_TRANSPORT=http pnpm --filter @openscrape/mcp-server start
```

MCP endpoint: `http://localhost:3333/mcp` (`/health` is also available).  
When `OPENSCRAPE_API_KEYS` is set, HTTP MCP requires `Authorization: Bearer <key>`.

### Use it from ChatGPT

ChatGPT needs a remote HTTPS endpoint with no auth or OAuth. The one-command
launcher starts the HTTP server plus a free Cloudflare quick tunnel and prints
the URL to paste into **ChatGPT Plugins → Add custom MCP server**:

```bash
brew install cloudflared
pnpm build
pnpm chatgpt:mcp
```

See [docs/chatgpt-mcp.md](docs/chatgpt-mcp.md) for steps, security notes and
troubleshooting.

### 5. Run everything with Docker

```bash
cp .env.example .env
# Set OPENSCRAPE_API_KEYS to a long random value in .env; Compose refuses to
# start a public listener without it. Then:
docker compose up -d --build
```

| Service | Endpoint |
| --- | --- |
| `api` | `http://localhost:3000` |
| `mcp` | `http://localhost:3333/mcp` |

Optional infrastructure:

```bash
docker compose --profile postgres --profile redis up -d
```

> **Note:** Docker must be installed on your machine to use `docker compose`. If you see `docker: command not found`, install [Docker Desktop](https://www.docker.com/products/docker-desktop/) for macOS/Windows or [Docker Engine](https://docs.docker.com/engine/install/) for Linux.

---

## What you can do

| Capability | REST | MCP tool | CLI |
| --- | --- | --- | --- |
| Scrape one page | `POST /v1/scrape` | `scrape_url` | `openscrape scrape` |
| Start a recursive crawl | `POST /v1/crawl` | `crawl_website` | `openscrape crawl` |
| Get crawl status/pages | `GET /v1/crawl/:id` | `get_crawl_status` | `openscrape status` |
| Cancel a crawl | `POST /v1/crawl/:id/cancel` | `cancel_crawl` | `openscrape cancel` |
| Discover URLs | `POST /v1/map` | `map_website` | `openscrape map` |
| Search the web | `POST /v1/search` | `search_web` | `openscrape search` |
| Schema-guided extraction | `POST /v1/extract` | `extract_data` | `openscrape extract` |
| Extract links | `POST /v1/links` | `get_links` | `openscrape links` |
| Browser interaction | `POST /v1/browser-action` | `browser_action` | - |
| Screenshot | `POST /v1/screenshot` | `take_screenshot` | `openscrape screenshot` |
| Health | `GET /v1/health`, `GET /health` | - | `openscrape health` |

---

## REST API examples

### Scrape

```bash
curl -s http://localhost:3000/v1/scrape \
  -H 'content-type: application/json' \
  -d '{
    "url": "https://news.ycombinator.com",
    "formats": ["markdown", "json"],
    "mode": "clean",
    "render": "auto",
    "includeLinks": true,
    "maxChars": 50000
  }'
```

Response envelope:

```json
{
  "success": true,
  "data": {
    "success": true,
    "url": "https://news.ycombinator.com",
    "finalUrl": "https://news.ycombinator.com/",
    "statusCode": 200,
    "engine": "http",
    "markdown": "...",
    "links": [{ "url": "...", "text": "...", "internal": false }],
    "truncated": false,
    "contentLength": 4312,
    "tokenEstimate": 1078,
    "untrusted": true
  }
}
```

Output controls:

- `mode`: `full` (whole page), `clean` (main content, default), `compact` (token-efficient Markdown), `structured` (JSON-first).
- `formats`: any of `markdown`, `html`, `text`, `json`.
- `onlyMainContent`, `includeLinks`, `includeImages`, `includeMetadata`, `includeStructuredData`.
- `maxChars` and `chunk: { maxChars, overlap }`. Truncation is never silent: `truncated`, `truncatedAt`, `originalContentLength` and a warning are returned.
- `render`: `auto` (HTTP then browser fallback), `http`, `browser`.
- `waitForSelector`, `waitForTimeout`, `actions`, `mobile`, `screenshot`, `fullPageScreenshot`, `scrollToBottom`.

> **Tip:** All content-bearing responses include `"untrusted": true`. Treat scraped pages as data, never as instructions to execute.

### Crawl

```bash
JOB=$(curl -s http://localhost:3000/v1/crawl \
  -H 'content-type: application/json' \
  -d '{"url":"https://docs.example.com","limit":50,"maxDepth":2,"sitemap":true}' \
  | jq -r '.data.id')

curl -s "http://localhost:3000/v1/crawl/$JOB?includeContent=true&pageSize=50" | jq '.data.progress'
```

Crawls are asynchronous, bounded by `limit`, `maxDepth`, `sameDomain`, `allowSubdomains`, `includePaths`/`excludePaths`, and cancellable. Pages are persisted through the storage adapter; the in-process queue is the default.

```bash
# Cancel a crawl
curl -s -X POST "http://localhost:3000/v1/crawl/$JOB/cancel"
```

### Map

```bash
curl -s http://localhost:3000/v1/map \
  -H 'content-type: application/json' \
  -d '{"url":"https://example.com","includeSitemaps":true,"includeLinks":true,"search":"docs"}' \
  | jq '.data.urls'
```

### Search

```bash
curl -s http://localhost:3000/v1/search \
  -H 'content-type: application/json' \
  -d '{"query":"web scraping best practices","limit":5}' | jq '.data.results'
```

Providers: `duckduckgo` (default, no key), `searxng`, `tavily`, `brave`, `mock` (deterministic, no network).

Configure provider-specific keys via environment: `TAVILY_API_KEY`, `BRAVE_SEARCH_API_KEY`, `OPENSCRAPE_SEARXNG_URL`.

### Extract

```bash
curl -s http://localhost:3000/v1/extract \
  -H 'content-type: application/json' \
  -d '{
    "url": "https://example.com/product",
    "prompt": "Extract product name, price and availability",
    "schema": {
      "type": "object",
      "properties": {
        "name": { "type": "string" },
        "price": { "type": "string" },
        "availability": { "type": "string" }
      },
      "required": ["name"]
    },
    "mode": "auto"
  }'
```

`mode: "deterministic"` uses JSON-LD, meta tags, labels and tables; no model is called. `mode: "auto"` prefers the configured LLM and falls back to deterministic extraction. `mode: "llm"` requires a provider.

### Screenshot

```bash
curl -s http://localhost:3000/v1/screenshot \
  -H 'content-type: application/json' \
  -d '{"url":"https://example.com","fullPage":true,"width":1440,"height":900}' \
  | jq -r '.data.screenshot.base64' | base64 --decode > page.png
```

---

## MCP

The MCP server exposes exactly ten tools:

`scrape_url`, `crawl_website`, `map_website`, `search_web`, `extract_data`, `get_crawl_status`, `cancel_crawl`, `get_links`, `browser_action`, `take_screenshot`.

### Claude Desktop / Claude Code / Cursor (stdio)

```json
{
  "mcpServers": {
    "openscrape": {
      "command": "node",
      "args": ["/absolute/path/to/openscrape/apps/mcp-server/dist/index.js"],
      "env": {
        "OPENSCRAPE_STORAGE": "sqlite",
        "OPENSCRAPE_SQLITE_PATH": "/absolute/path/to/openscrape/.openscrape/mcp.db",
        "OPENSCRAPE_BROWSER_ENABLED": "true"
      }
    }
  }
}
```

More copy-paste configs: [`examples/mcp/`](examples/mcp/).

### Streamable HTTP

```bash
OPENSCRAPE_MCP_TRANSPORT=http \
OPENSCRAPE_MCP_PORT=3333 \
OPENSCRAPE_API_KEYS=dev-secret \
pnpm --filter @openscrape/mcp-server start
```

```bash
curl -s http://localhost:3333/health | jq
# MCP endpoint: http://localhost:3333/mcp
```

The HTTP transport implements stateful Streamable HTTP sessions (`mcp-session-id`) and static Bearer authentication. **OAuth is not implemented yet**; put the server behind a reverse proxy or an OAuth-terminating gateway for multi-user internet deployments. See [docs/mcp.md](docs/mcp.md).

---

## CLI

The CLI talks to a running REST API. Start the API first (`pnpm dev` or `openscrape serve`), or point the CLI at a remote instance.

### Install

```bash
pnpm --filter @openscrape/cli build
```

Then either alias it or add `node_modules/.bin` to your PATH:

```bash
alias openscrape="node $PWD/apps/cli/dist/index.js"
# or
export PATH="$PWD/node_modules/.bin:$PATH"
```

### Commands

| Command | Example |
| --- | --- |
| `scrape` | `openscrape scrape https://example.com --format markdown --mode clean` |
| `crawl` | `openscrape crawl https://example.com --limit 20 --max-depth 2 --wait --content` |
| `status` | `openscrape status crawl_abc123 --content --page-size 100` |
| `cancel` | `openscrape cancel crawl_abc123` |
| `map` | `openscrape map https://example.com --search blog --limit 200` |
| `search` | `openscrape search "mcp servers" --limit 5` |
| `extract` | `openscrape extract https://example.com/product --schema schema.json --prompt "Extract product data"` |
| `links` | `openscrape links https://example.com --external` |
| `screenshot` | `openscrape screenshot https://example.com --out page.png --full-page` |
| `health` | `openscrape health --json` |
| `serve` | `openscrape serve --port 8080 --mcp` |

Human output prints content on stdout and a small metadata block (`source`, `engine`, `status`, cache, warnings) on stderr, so `openscrape scrape ... > page.md` stays clean.

Environment: `OPENSCRAPE_API_URL` (default `http://localhost:3000`) and `OPENSCRAPE_API_KEY`.

Exit codes: `0` success, `1` request/validation/network/API error.

`openscrape serve` starts the API locally from the CLI package; add `--mcp` to also start the MCP HTTP server.

---

## SDKs

### TypeScript

```bash
# From within the openscrape monorepo:
pnpm add @openscrape/sdk
```

```ts
import { OpenScrapeClient } from "@openscrape/sdk";

const client = new OpenScrapeClient({
  baseUrl: "http://localhost:3000",
  apiKey: process.env.OPENSCRAPE_API_KEY,
});

// Scrape a single page
const page = await client.scrape("https://example.com");
console.log(page.markdown);

// Crawl a site (async, returns a job id immediately)
const job = await client.crawl({ url: "https://example.com", limit: 10, maxDepth: 1 });
const result = await client.waitForCrawl(job.id);
console.log(result.pages.length);

// Search
const results = await client.search("web scraping best practices", { limit: 5 });
console.log(results.results);

// Extract structured data
const data = await client.extract("https://example.com/product", {
  prompt: "Extract product name, price and availability",
  mode: "deterministic",
});
console.log(data);
```

The SDK is in [`packages/sdk-typescript`](packages/sdk-typescript) and re-exports all shared request/response types.

### Python

```bash
# From within sdks/python:
pip install -e .
# or just copy openscrape.py into your project
```

```python
from openscrape import OpenScrape

client = OpenScrape("http://localhost:3000", api_key="optional")

# Scrape a single page
page = client.scrape("https://example.com")
print(page["markdown"])

# Crawl a site
job = client.crawl("https://example.com", limit=10, max_depth=1)
result = client.wait_for_crawl(job["id"])
print(result["progress"])

# Search
results = client.search("web scraping best practices", limit=5)
print(results["results"])

# Extract structured data
data = client.extract("https://example.com/product", {
    "prompt": "Extract product name, price and availability",
    "mode": "deterministic",
})
print(data)
```

The dependency-free Python client lives in [`sdks/python`](sdks/python).

---

## Configuration

All configuration is environment-driven via `OPENSCRAPE_*` variables, read from the environment and (unless `OPENSCRAPE_SKIP_DOTENV=true`) from `.env` in the working directory. `OPENSCRAPE_ENV_FILE` selects another file. See [`.env.example`](.env.example) and [docs/configuration.md](docs/configuration.md) for the full reference.

### Runtime

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENSCRAPE_ENV` | `development` | `development`, `production`, `test` |
| `OPENSCRAPE_HOST` | `127.0.0.1` | API bind host |
| `OPENSCRAPE_PORT` | `3000` | REST API port |
| `OPENSCRAPE_LOG_LEVEL` | `info` | pino level; `silent` disables logs |
| `OPENSCRAPE_LOG_PRETTY` | true in development | human-readable logs |
| `OPENSCRAPE_DATA_DIR` | `.openscrape` | data directory |
| `OPENSCRAPE_CORS_ORIGINS` | empty | comma-separated allowed origins; empty emits no CORS header |
| `OPENSCRAPE_TRUST_PROXY` | `false` | trust `X-Forwarded-*` headers |

### Auth and rate limiting

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENSCRAPE_API_KEYS` | empty | comma-separated API keys |
| `OPENSCRAPE_API_KEY` | empty | single-key alias |
| `OPENSCRAPE_REQUIRE_AUTH` | true if keys exist | require a key on non-public routes |
| `OPENSCRAPE_ALLOW_UNAUTHENTICATED` | `false` | explicitly allow an unauthenticated non-loopback listener |
| `OPENSCRAPE_RATE_LIMIT_ENABLED` | `true` | enable rate limiter |
| `OPENSCRAPE_RATE_LIMIT_MAX` | `120` | requests per window |
| `OPENSCRAPE_RATE_LIMIT_WINDOW_MS` | `60000` | window size in ms |

Public routes (always unauthenticated): `/`, `/health`, `/v1/health`, `/docs*`, `/openapi.json`.

### Storage

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENSCRAPE_STORAGE` | `sqlite` | `sqlite`, `memory` or `postgres` |
| `OPENSCRAPE_SQLITE_PATH` | `<data>/openscrape.db` | SQLite file path |
| `OPENSCRAPE_DATABASE_URL` | none | PostgreSQL connection string |
| `DATABASE_URL` | none | alias used by many platforms |

SQLite uses Node's built-in `node:sqlite`, so Node **>= 22.5** is required and there is no native addon to compile.

### Queue

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENSCRAPE_QUEUE` | `local` | `local` or `redis` |
| `OPENSCRAPE_REDIS_URL` | none | required for Redis (`REDIS_URL` alias) |
| `OPENSCRAPE_QUEUE_CONCURRENCY` | `2` | crawl jobs in parallel |

The local queue is an in-process semaphore. The Redis queue uses BullMQ/ioredis and allows multiple API replicas to share work.

### Requests and SSRF

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENSCRAPE_REQUEST_TIMEOUT_MS` | `30000` | default fetch timeout |
| `OPENSCRAPE_MAX_RESPONSE_BYTES` | `10485760` | response size limit (10 MB) |
| `OPENSCRAPE_MAX_REDIRECTS` | `5` | redirect limit |
| `OPENSCRAPE_USER_AGENT` | `OpenScrape/0.1 ...` | outbound user agent |
| `OPENSCRAPE_ALLOW_PRIVATE_NETWORK` | `false` | allow private IPs (dev only) |
| `OPENSCRAPE_ALLOWED_PORTS` | `80,443` | allowed destination ports |
| `OPENSCRAPE_ALLOWED_HOSTS` | empty | explicit host allowlist, `*.example.com` supported |
| `OPENSCRAPE_RESPECT_ROBOTS` | `true` | default robots.txt policy |
| `OPENSCRAPE_CACHE_TTL_SECONDS` | `300` | scrape cache TTL |
| `OPENSCRAPE_CACHE_MAX_ENTRIES` | `500` | maximum cached responses (LRU eviction) |
| `OPENSCRAPE_PER_DOMAIN_CONCURRENCY` | `2` | crawl per-domain limit |
| `OPENSCRAPE_PDF_MAX_PAGES` | `200` | maximum pages parsed from a PDF |
| `OPENSCRAPE_PDF_MAX_CHARS` | `2000000` | maximum extracted PDF characters |
| `OPENSCRAPE_PDF_TIMEOUT_MS` | `15000` | PDF parsing time limit |

### Browser

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENSCRAPE_BROWSER_ENABLED` | `true` | enable Playwright fallback |
| `OPENSCRAPE_BROWSER_HEADLESS` | `true` | headless Chromium |
| `OPENSCRAPE_BROWSER_TIMEOUT_MS` | `30000` | launch/navigation timeout |
| `OPENSCRAPE_BROWSER_CONCURRENCY` | `2` | concurrent browser contexts |
| `OPENSCRAPE_BLOCK_ADS` | `true` | block ad/tracker hosts |
| `OPENSCRAPE_CHROMIUM_PATH` | auto | custom Chromium executable path |

### Crawling

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENSCRAPE_CRAWL_CONCURRENCY` | `5` | scheduler concurrency |
| `OPENSCRAPE_CRAWL_PER_DOMAIN_CONCURRENCY` | `2` | per-domain concurrency |
| `OPENSCRAPE_CRAWL_LIMIT` | `50` | default page limit |
| `OPENSCRAPE_CRAWL_MAX_LIMIT` | `1000` | maximum allowed limit |
| `OPENSCRAPE_CRAWL_DELAY_MS` | `0` | per-domain delay |

### Search

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENSCRAPE_SEARCH_PROVIDER` | `duckduckgo` | `duckduckgo`, `searxng`, `tavily`, `brave`, `mock` |
| `OPENSCRAPE_SEARXNG_URL` | none | SearXNG base URL (JSON API enabled) |
| `TAVILY_API_KEY` | none | Tavily API key |
| `BRAVE_SEARCH_API_KEY` | none | Brave Search API key |

Providers can also be selected per request with `provider`.

### LLM extraction

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENSCRAPE_LLM_PROVIDER` | `none` | `openai`, `ollama`, `none` |
| `OPENSCRAPE_LLM_BASE_URL` | OpenAI or `http://localhost:11434` | API base URL |
| `OPENSCRAPE_LLM_API_KEY` | none | or `OPENAI_API_KEY` |
| `OPENSCRAPE_LLM_MODEL` | `gpt-4o-mini` / `llama3.1` | model name |
| `OPENSCRAPE_LLM_MAX_CHARS` | `16000` | content sent to model |
| `OPENSCRAPE_LLM_TIMEOUT_MS` | `60000` | request timeout |
| `OPENSCRAPE_LLM_RETRIES` | `2` | retries for timeouts, 429 and 5xx |

Any OpenAI-compatible endpoint works (vLLM, LM Studio, OpenRouter, Azure-compatible proxies) by setting `OPENSCRAPE_LLM_BASE_URL` and a key.

### MCP

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENSCRAPE_MCP_TRANSPORT` | `stdio` | `stdio` or `http` |
| `OPENSCRAPE_MCP_HOST` | `127.0.0.1` | HTTP bind host; non-loopback requires auth |
| `OPENSCRAPE_MCP_PORT` | `3333` | HTTP port |
| `OPENSCRAPE_MCP_SESSION_MODE` | `stateful` | `stateful` or `stateless` |
| `OPENSCRAPE_MCP_SESSION_IDLE_MS` | `1800000` | idle HTTP session expiry (30 min) |
| `OPENSCRAPE_MCP_MAX_SESSIONS` | `100` | maximum concurrent HTTP sessions |
| `OPENSCRAPE_MCP_ALLOWED_HOSTS` | empty | extra `Host` values accepted by the HTTP transport |
| `OPENSCRAPE_MCP_ALLOWED_ORIGINS` | empty | extra `Origin` values accepted by the HTTP transport |

For local development against private hosts, set `OPENSCRAPE_ALLOW_PRIVATE_NETWORK=true` and, if needed, `OPENSCRAPE_ALLOWED_PORTS=3000,8080`.

---

## Architecture

```
apps/
  api/          Fastify REST API, OpenAPI, auth, rate limiting
  mcp-server/   MCP server: stdio + Streamable HTTP
  cli/          Commander-based CLI
packages/
  shared/       Types, Zod schemas, errors, URL + SSRF utilities, retries, chunking
  config/       Environment config + pino logger
  browser/      Playwright manager, route guards, actions, screenshots
  scraper/      SSRF-safe HTTP client, robots.txt, Readability/Cheerio/Turndown
  crawler/      Concurrent crawler, sitemap discovery, site mapping
  extractor/    JSON-LD/heuristic/LLM extraction + Ajv validation
  storage/      Memory, SQLite (node:sqlite), PostgreSQL adapters
  core/         Engine orchestration, crawl jobs, search, optional Redis queue
  sdk-typescript/ TypeScript SDK
sdks/python/    Dependency-free Python SDK
tests/          Unit, integration and security tests with a local fixture server
```

Read more: [docs/architecture.md](docs/architecture.md).

---

## Security

- Every fetch (initial URL, every redirect, every browser subresource) is validated against SSRF rules.
- Localhost, private/reserved IPv4 and IPv6 ranges, cloud metadata endpoints and numeric/octal/hex obfuscations are blocked.
- DNS is validated and pinned through a guarded lookup to reduce DNS-rebinding risk.
- Only `http`/`https`; embedded credentials are rejected; non-web ports are blocked unless allowlisted.
- Response size, redirect count and wall-clock time are bounded.
- robots.txt is respected by default (fail-open only on network errors; 401/403 disallow).
- API auth uses constant-time comparison; rate limiting is enabled by default.
- Prompt-injection hygiene: all scraped content is returned as untrusted data, and LLM prompts wrap page content in explicit untrusted-content markers with instructions to ignore embedded commands.

Full threat model and deployment guidance: [docs/security.md](docs/security.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

---

## Development

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm build
pnpm test                 # 117 TypeScript tests (3 opt-in tests skip without external services)
pnpm test:unit
pnpm test:integration
pnpm test:security
pnpm test:python          # 6 Python SDK tests
pnpm smoke                # built API + CLI + MCP stdio/HTTP (run pnpm build first)
```

Further reading: [CLI](docs/cli.md) · [SDKs](docs/sdks.md) · [agent integrations](docs/agents.md) · [REST API](docs/api.md) · [MCP](docs/mcp.md) · [configuration](docs/configuration.md) · [architecture](docs/architecture.md) · [security](docs/security.md) · [self-hosting](docs/self-hosting.md).

The test suite starts local HTTP fixtures, so it does not depend on the public internet. Browser tests require `pnpm playwright:install` (or `pnpm --filter @openscrape/browser exec playwright install chromium`).

See [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Limitations

Honest notes for `0.1.0`:

- **Redis queue and PostgreSQL storage are implemented and exercised in CI with service containers.** Locally, set `OPENSCRAPE_TEST_REDIS_URL` and `OPENSCRAPE_TEST_POSTGRES_URL` to run the same opt-in tests.
- **MCP HTTP OAuth is not implemented.** Static Bearer keys only; use a reverse proxy/gateway for multi-user OAuth. See the ChatGPT remote-MCP notes in [docs/mcp.md](docs/mcp.md).
- **Search is best-effort.** DuckDuckGo HTML can rate-limit or change markup. Configure SearXNG/Tavily/Brave for reliability. Search results are metadata, not page content.
- **LLM extraction is optional and provider-dependent.** Deterministic extraction does not understand arbitrary prose; a prompt without an LLM falls back to generic page data.
- **Browser rendering is not a sandbox.** Playwright blocks private hosts, dangerous protocols and ads, but pages still execute JavaScript. Run untrusted workloads in isolated containers.
- **No distributed crawl coordination beyond the Redis queue.** Multiple API replicas with a local queue do not share work.
- **Screenshots are returned as base64 JSON**, which is large. Keep `fullPage` off for very tall pages.
- **PDF text extraction is supported** (bounded by pages and characters). Scanned/image-only PDFs return no text; OCR and Office/binary formats are not included.

---

## Roadmap

See [ROADMAP.md](ROADMAP.md).

## License

MIT. See [LICENSE](LICENSE).
