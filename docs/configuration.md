# Configuration

OpenScrape reads `OPENSCRAPE_*` variables from the environment and, unless `OPENSCRAPE_SKIP_DOTENV=true`, from `.env` in the working directory. `OPENSCRAPE_ENV_FILE` selects another file.

## Runtime

| Variable | Default | Description |
| --- | --- | --- |
| `OPENSCRAPE_ENV` | `development` | `development`, `production`, `test` |
| `OPENSCRAPE_HOST` | `127.0.0.1` | API bind host |
| `OPENSCRAPE_PORT` | `3000` | API port |
| `OPENSCRAPE_LOG_LEVEL` | `info` | pino level; `silent` disables logs |
| `OPENSCRAPE_LOG_PRETTY` | true in development | human-readable logs |
| `OPENSCRAPE_DATA_DIR` | `.openscrape` | data directory |
| `OPENSCRAPE_CORS_ORIGINS` | empty (no CORS header) | comma-separated allowed origins |
| `OPENSCRAPE_TRUST_PROXY` | `false` | trust `X-Forwarded-*` |

## Auth and rate limiting

| Variable | Default | Description |
| --- | --- | --- |
| `OPENSCRAPE_API_KEYS` | empty | comma-separated keys |
| `OPENSCRAPE_API_KEY` | empty | single-key alias |
| `OPENSCRAPE_REQUIRE_AUTH` | true if keys exist | require a key |
| `OPENSCRAPE_ALLOW_UNAUTHENTICATED` | `false` | explicitly allow an unauthenticated non-loopback listener |
| `OPENSCRAPE_RATE_LIMIT_ENABLED` | `true` | enable limiter |
| `OPENSCRAPE_RATE_LIMIT_MAX` | `120` | requests per window |
| `OPENSCRAPE_RATE_LIMIT_WINDOW_MS` | `60000` | window size |

When auth is enabled, `/v1/health`, `/health`, `/`, `/docs*` and `/openapi.json` stay public. Rate limits apply to non-public routes and are per API instance (in-memory).

## Storage

| Variable | Default | Description |
| --- | --- | --- |
| `OPENSCRAPE_STORAGE` | `sqlite` | `sqlite`, `memory`, `postgres` |
| `OPENSCRAPE_SQLITE_PATH` | `<data>/openscrape.db` | SQLite file |
| `OPENSCRAPE_DATABASE_URL` | none | PostgreSQL connection string |
| `DATABASE_URL` | none | alias used by many platforms |

SQLite uses Node's built-in `node:sqlite`, so Node **>= 22.5** is required and there is no native addon to compile.

## Queue

| Variable | Default | Description |
| --- | --- | --- |
| `OPENSCRAPE_QUEUE` | `local` | `local` or `redis` |
| `OPENSCRAPE_REDIS_URL` | none | required for Redis |
| `REDIS_URL` | none | alias |
| `OPENSCRAPE_QUEUE_CONCURRENCY` | `2` | crawl jobs in parallel |

The local queue is an in-process semaphore. The Redis queue uses BullMQ/ioredis and allows multiple API replicas to share work.

## Requests and SSRF

| Variable | Default | Description |
| --- | --- | --- |
| `OPENSCRAPE_REQUEST_TIMEOUT_MS` | `30000` | default fetch timeout |
| `OPENSCRAPE_MAX_RESPONSE_BYTES` | `10485760` | response size limit |
| `OPENSCRAPE_MAX_REDIRECTS` | `5` | redirect limit |
| `OPENSCRAPE_USER_AGENT` | `OpenScrape/0.1 ...` | outbound UA |
| `OPENSCRAPE_ALLOW_PRIVATE_NETWORK` | `false` | allow private IPs |
| `OPENSCRAPE_ALLOWED_PORTS` | `80,443` | allowed destination ports |
| `OPENSCRAPE_ALLOWED_HOSTS` | empty | explicit host allowlist, `*.example.com` supported |
| `OPENSCRAPE_RESPECT_ROBOTS` | `true` | default robots policy |
| `OPENSCRAPE_CACHE_TTL_SECONDS` | `300` | scrape cache TTL |
| `OPENSCRAPE_CACHE_MAX_ENTRIES` | `500` | maximum cached responses (LRU eviction) |
| `OPENSCRAPE_PER_DOMAIN_CONCURRENCY` | `2` | crawl per-domain limit |
| `OPENSCRAPE_PDF_MAX_PAGES` | `200` | maximum pages parsed from a PDF |
| `OPENSCRAPE_PDF_MAX_CHARS` | `2000000` | maximum extracted PDF characters |
| `OPENSCRAPE_PDF_TIMEOUT_MS` | `15000` | PDF parsing time limit |

`OPENSCRAPE_ALLOW_PRIVATE_NETWORK=true` bypasses private-IP checks for HTTP and browser, but ports and protocols are still validated. Use it only for trusted local development.

## Browser

| Variable | Default | Description |
| --- | --- | --- |
| `OPENSCRAPE_BROWSER_ENABLED` | `true` | enable Playwright |
| `OPENSCRAPE_BROWSER_HEADLESS` | `true` | headless Chromium |
| `OPENSCRAPE_BROWSER_TIMEOUT_MS` | `30000` | launch/navigation timeout |
| `OPENSCRAPE_BROWSER_CONCURRENCY` | `2` | concurrent contexts |
| `OPENSCRAPE_BLOCK_ADS` | `true` | block ad/tracker hosts |
| `OPENSCRAPE_CHROMIUM_PATH` | auto | custom Chromium executable |

## Crawling

| Variable | Default | Description |
| --- | --- | --- |
| `OPENSCRAPE_CRAWL_CONCURRENCY` | `5` | scheduler concurrency |
| `OPENSCRAPE_CRAWL_PER_DOMAIN_CONCURRENCY` | `2` | per-domain concurrency |
| `OPENSCRAPE_CRAWL_LIMIT` | `50` | default page limit |
| `OPENSCRAPE_CRAWL_MAX_LIMIT` | `1000` | maximum allowed limit |
| `OPENSCRAPE_CRAWL_DELAY_MS` | `0` | per-domain delay |

## Search

| Variable | Default | Description |
| --- | --- | --- |
| `OPENSCRAPE_SEARCH_PROVIDER` | `duckduckgo` | default provider |
| `OPENSCRAPE_SEARXNG_URL` | none | SearXNG base URL (JSON API enabled) |
| `TAVILY_API_KEY` | none | Tavily key |
| `BRAVE_SEARCH_API_KEY` | none | Brave key |

Providers can also be selected per request with `provider`.

## LLM extraction

| Variable | Default | Description |
| --- | --- | --- |
| `OPENSCRAPE_LLM_PROVIDER` | `none` | `openai`, `ollama`, `none` |
| `OPENSCRAPE_LLM_BASE_URL` | OpenAI or `http://localhost:11434` | API base |
| `OPENSCRAPE_LLM_API_KEY` | none | or `OPENAI_API_KEY` |
| `OPENSCRAPE_LLM_MODEL` | `gpt-4o-mini` / `llama3.1` | model |
| `OPENSCRAPE_LLM_MAX_CHARS` | `16000` | content sent to model |
| `OPENSCRAPE_LLM_TIMEOUT_MS` | `60000` | request timeout |
| `OPENSCRAPE_LLM_RETRIES` | `2` | retries for timeouts, 429 and 5xx |

Any OpenAI-compatible endpoint works (vLLM, LM Studio, OpenRouter, Azure-compatible proxies) by setting `OPENSCRAPE_LLM_BASE_URL` and a key.

## Crawl webhooks

| Variable | Default | Description |
| --- | --- | --- |
| `OPENSCRAPE_WEBHOOK_SECRET` | none | HMAC-SHA256 signing secret; required for webhooks unless the request supplies `webhook.secret` |
| `OPENSCRAPE_WEBHOOK_TIMEOUT_MS` | `10000` | per-delivery timeout |
| `OPENSCRAPE_WEBHOOK_RETRIES` | `2` | retries after the first failed attempt |

Deliveries send `X-Firecrawl-Signature: sha256=<hex>` and
`X-Openscrape-Event`. Redirects are not followed and the target URL is
validated by the same SSRF policy as scraping. Delivery outcomes are recorded
on the crawl job and returned by `GET /v1/crawl/:id`.

## MCP

| Variable | Default | Description |
| --- | --- | --- |
| `OPENSCRAPE_MCP_TRANSPORT` | `stdio` | `stdio` or `http` |
| `OPENSCRAPE_MCP_HOST` | `127.0.0.1` | HTTP bind host; non-loopback requires auth |
| `OPENSCRAPE_MCP_PORT` | `3333` | HTTP port |
| `OPENSCRAPE_MCP_SESSION_MODE` | `stateful` | `stateful` or `stateless` |
| `OPENSCRAPE_MCP_SESSION_IDLE_MS` | `1800000` | idle HTTP session expiry (30 min) |
| `OPENSCRAPE_MCP_MAX_SESSIONS` | `100` | maximum concurrent HTTP sessions |
| `OPENSCRAPE_MCP_ALLOWED_HOSTS` | empty | extra accepted `Host` values |
| `OPENSCRAPE_MCP_ALLOWED_ORIGINS` | empty | extra accepted `Origin` values |

## Validation

Startup fails fast for invalid combinations:

- `OPENSCRAPE_REQUIRE_AUTH=true` with no keys.
- `postgres` storage without a database URL.
- `redis` queue without a Redis URL.
- `searxng`/`tavily`/`brave` search without the required configuration.
