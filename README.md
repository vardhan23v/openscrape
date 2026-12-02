# OpenScrape

**One engine. Every agent.**

OpenScrape is an open-source, self-hostable web scraping, crawling, mapping, search and structured-extraction engine. It exposes the same capabilities over a REST API, a Model Context Protocol (MCP) server, a CLI, and TypeScript and Python SDKs, so the same tool works with Claude, ChatGPT-style clients, Cursor, LangChain, OpenAI function calling, n8n, or your own code.

It needs **no paid API keys** to start: HTTP scraping, browser rendering, sitemap discovery, crawling, deterministic extraction and DuckDuckGo search work out of the box. Redis, PostgreSQL, SearXNG, Tavily, Brave and LLM extraction are optional.

- **HTTP-first, browser when needed.** Fast Undici requests with automatic Playwright fallback for JavaScript-heavy pages.
- **Agent-native output.** Full, clean, compact and structured modes; Markdown, text, HTML and JSON; chunking, token estimates and explicit truncation metadata.
- **MCP server built in.** Ten tools over stdio or Streamable HTTP, usable by Claude Desktop, Claude Code, Cursor and any MCP client.
- **Security by default.** SSRF protection, private-IP and cloud-metadata blocking, DNS-rebinding mitigation, redirect re-validation, robots.txt support, size and time limits, API keys, rate limiting.
- **Untrusted content is labelled.** Scraped pages are data, never instructions. API, MCP and SDK responses carry `untrusted: true`.
- **Self-hostable and boring to run.** SQLite by default (or memory/Postgres), optional Redis queue, Docker and docker compose included.

> **Status:** `0.1.0`. The core is implemented and covered by an automated test suite (50 TypeScript tests plus 6 Python SDK tests: HTTP scraping, browser rendering, crawling, mapping, extraction, API, MCP, SDK and SSRF). Optional Redis and PostgreSQL adapters compile and are wired in but are not exercised by CI in this release. See [Limitations](#limitations).

---

## Quick start

Requirements: **Node.js >= 22.5** (for the built-in `node:sqlite`) and **pnpm >= 9**.

```bash
git clone https://github.com/openscrape/openscrape.git
cd openscrape
pnpm install
pnpm playwright:install      # downloads Chromium for browser rendering
pnpm build
pnpm dev                      # REST API on http://localhost:3000
```

Check it:

```bash
curl http://localhost:3000/v1/health | jq

curl -s http://localhost:3000/v1/scrape \
  -H 'content-type: application/json' \
  -d '{"url":"https://example.com","formats":["markdown"],"includeLinks":true}' | jq -r '.data.markdown'
```

API docs (Swagger UI): <http://localhost:3000/docs>  
OpenAPI JSON: <http://localhost:3000/openapi.json>

### Run the MCP server

```bash
# stdio (for Claude Desktop, Claude Code, Cursor, ...)
pnpm --filter @openscrape/mcp-server start

# Streamable HTTP on port 3333
OPENSCRAPE_MCP_TRANSPORT=http pnpm --filter @openscrape/mcp-server start
```

MCP endpoint: `http://localhost:3333/mcp` (`/health` is also available). When `OPENSCRAPE_API_KEYS` is set, HTTP MCP requires `Authorization: Bearer <key>`.

### Run everything with Docker

```bash
cp .env.example .env
docker compose up -d --build
# API:  http://localhost:3000
# MCP:  http://localhost:3333/mcp
```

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

### Crawl

```bash
JOB=$(curl -s http://localhost:3000/v1/crawl \
  -H 'content-type: application/json' \
  -d '{"url":"https://docs.example.com","limit":50,"maxDepth":2,"sitemap":true}' \
  | jq -r '.data.id')

curl -s "http://localhost:3000/v1/crawl/$JOB?includeContent=true&pageSize=50" | jq '.data.progress'
```

Crawls are asynchronous, bounded by `limit`, `maxDepth`, `sameDomain`, `allowSubdomains`, `includePaths`/`excludePaths`, and cancellable. Pages are persisted through the storage adapter; the in-process queue is the default.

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

The CLI talks to a running API.

```bash
pnpm --filter @openscrape/cli build
alias openscrape="node $PWD/apps/cli/dist/index.js"

openscrape scrape https://example.com --format markdown
openscrape crawl https://example.com --limit 20 --max-depth 2 --wait --content
openscrape status crawl_abc123
openscrape map https://example.com --search blog
openscrape search "mcp servers" --limit 5
openscrape extract https://example.com/product --schema schema.json --prompt "Extract product data"
openscrape screenshot https://example.com --out page.png --full-page
openscrape health
```

Environment: `OPENSCRAPE_API_URL` (default `http://localhost:3000`) and `OPENSCRAPE_API_KEY`.

`openscrape serve` starts the API locally from the CLI package; add `--mcp` to also start the MCP HTTP server.

---

## SDKs

### TypeScript

```ts
import { OpenScrapeClient } from "@openscrape/sdk";

const client = new OpenScrapeClient({
  baseUrl: "http://localhost:3000",
  apiKey: process.env.OPENSCRAPE_API_KEY,
});

const page = await client.scrape("https://example.com");
console.log(page.markdown);

const job = await client.crawl({ url: "https://example.com", limit: 10, maxDepth: 1 });
const result = await client.waitForCrawl(job.id);
console.log(result.pages.length);
```

The SDK is in [`packages/sdk-typescript`](packages/sdk-typescript) and re-exports all shared request/response types.

### Python

```python
from openscrape import OpenScrape

client = OpenScrape("http://localhost:3000", api_key="optional")
page = client.scrape("https://example.com")
print(page["markdown"])

job = client.crawl("https://example.com", limit=10, max_depth=1)
result = client.wait_for_crawl(job["id"])
print(result["progress"])
```

The dependency-free Python client lives in [`sdks/python`](sdks/python).

---

## Configuration

All configuration is environment-driven; see [`.env.example`](.env.example) and [docs/configuration.md](docs/configuration.md).

Highlights:

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENSCRAPE_PORT` | `3000` | REST API port |
| `OPENSCRAPE_API_KEYS` | empty | Comma-separated API keys; empty disables auth |
| `OPENSCRAPE_STORAGE` | `sqlite` | `sqlite`, `memory` or `postgres` |
| `OPENSCRAPE_QUEUE` | `local` | `local` or `redis` |
| `OPENSCRAPE_ALLOW_PRIVATE_NETWORK` | `false` | Opt-in private network access (tests/local) |
| `OPENSCRAPE_ALLOWED_HOSTS` | empty | Explicit host allowlist, supports `*.example.com` |
| `OPENSCRAPE_BROWSER_ENABLED` | `true` | Enable Playwright fallback |
| `OPENSCRAPE_RESPECT_ROBOTS` | `true` | Respect robots.txt by default |
| `OPENSCRAPE_SEARCH_PROVIDER` | `duckduckgo` | `duckduckgo`, `searxng`, `tavily`, `brave`, `mock` |
| `OPENSCRAPE_LLM_PROVIDER` | `none` | `openai`, `ollama` or `none` |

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
pnpm test                 # 50 TypeScript tests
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

- **Redis queue and PostgreSQL storage are implemented but not covered by CI.** SQLite and in-memory are the tested paths.
- **MCP HTTP OAuth is not implemented.** Static Bearer keys only; use a reverse proxy/gateway for multi-user OAuth.
- **Search is best-effort.** DuckDuckGo HTML can rate-limit or change markup. Configure SearXNG/Tavily/Brave for reliability. Search results are metadata, not page content.
- **LLM extraction is optional and provider-dependent.** Deterministic extraction does not understand arbitrary prose; a prompt without an LLM falls back to generic page data.
- **Browser rendering is not a sandbox.** Playwright blocks private hosts, dangerous protocols and ads, but pages still execute JavaScript. Run untrusted workloads in isolated containers.
- **No distributed crawl coordination beyond the Redis queue.** Multiple API replicas with a local queue do not share work.
- **Screenshots are returned as base64 JSON**, which is large. Keep `fullPage` off for very tall pages.
- **PDF and binary document parsing are not included.** Only text-like content is supported.

---

## Roadmap

See [ROADMAP.md](ROADMAP.md).

## License

MIT. See [LICENSE](LICENSE).
