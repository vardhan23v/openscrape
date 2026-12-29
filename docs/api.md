# REST API

Base URL: `http://localhost:3000`

- All `/v1/*` endpoints except `/v1/health` require authentication when `OPENSCRAPE_API_KEYS` is set.
- Send `Authorization: Bearer <key>` or `x-api-key: <key>`.
- Every response includes a `requestId`; failures use a consistent envelope.
- Interactive docs: `/docs`. OpenAPI 3.1 JSON: `/openapi.json`.

## Response envelopes

Success:

```json
{ "success": true, "data": { }, "meta": { } }
```

Error:

```json
{
  "success": false,
  "error": {
    "code": "BLOCKED_HOST",
    "message": "Requests to localhost, private and metadata hosts are blocked: 127.0.0.1",
    "details": { },
    "retryable": false,
    "expose": true
  },
  "requestId": "req-1"
}
```

Common codes: `VALIDATION_ERROR` (400), `INVALID_URL` (400), `BLOCKED_URL`/`BLOCKED_HOST`/`BLOCKED_PORT`/`BLOCKED_PROTOCOL` (400), `AUTH_REQUIRED` (401), `ROBOTS_DISALLOWED`/`FORBIDDEN` (403), `NOT_FOUND`/`CRAWL_NOT_FOUND` (404), `TOO_LARGE` (413), `UNSUPPORTED_CONTENT` (415), `EXTRACTION_ERROR` (422), `RATE_LIMITED` (429), `CANCELLED` (499), `TIMEOUT` (504), `FETCH_ERROR`/`HTTP_ERROR`/`DNS_ERROR`/`SEARCH_ERROR`/`LLM_ERROR` (502), `INTERNAL` (500).

---

## `POST /v1/scrape`

Scrape one URL.

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `url` | string | required | Absolute http(s) URL |
| `formats` | array | `["markdown"]` | `markdown`, `html`, `text`, `json` |
| `mode` | string | `clean` | `full`, `clean`, `compact`, `structured` |
| `render` | string | `auto` | `auto`, `http`, `browser` |
| `onlyMainContent` | boolean | `true` | Readability main content |
| `includeLinks` | boolean | `true` | Add classified links |
| `includeImages` | boolean | `false` | Add images |
| `includeMetadata` | boolean | `true` | Title, description, OG, etc. |
| `includeStructuredData` | boolean | `true` | JSON-LD/microdata |
| `maxChars` | integer | none | Explicit truncation (min 200) |
| `chunk` | object | none | `{ maxChars: 500..200000, overlap }` |
| `timeoutMs` | integer | `30000` | 1s..120s |
| `waitForSelector` | string | none | Browser wait |
| `waitForTimeout` | integer | none | Extra browser wait |
| `actions` | array | none | Browser actions before extraction |
| `mobile` | boolean | `false` | Mobile viewport/UA |
| `screenshot` | boolean | `false` | Include PNG |
| `fullPageScreenshot` | boolean | `false` | Full-page capture |
| `scrollToBottom` | boolean | `false` | Scroll before capture |
| `maxScrolls` | integer | `5` | Scroll steps |
| `cache` | boolean | `true` | Serve/store cache |
| `cacheTtlSeconds` | integer | server default | 0 disables |
| `respectRobotsTxt` | boolean | `true` | robots.txt policy |
| `headers` | object | none | Extra request headers |
| `locale` | string | none | Browser locale |
| `viewport` | object | none | `{ width, height }` |

Response: `ScrapeResult` with `engine`, `markdown`/`text`/`html`/`json`, `title`, `metadata`, `headings`, `links`, `images`, `structuredData`, `truncated`, `truncatedAt`, `originalContentLength`, `contentLength`, `tokenEstimate`, `tookMs`, `cached`, `warnings`, `untrusted`.

`X-Cache: HIT|MISS` is returned.

```bash
curl -s localhost:3000/v1/scrape -H 'content-type: application/json' \
  -d '{"url":"https://example.com","formats":["markdown","json"]}' | jq
```

---

## `POST /v1/batch/scrape`

Scrape up to 50 URLs in one request with bounded concurrency. Each item succeeds or fails independently.

| Field | Type | Default |
| --- | --- | --- |
| `urls` | array | required |
| `formats` | array | `["markdown"]` |
| `concurrency` | integer | `3` (max 10) |

All `POST /v1/scrape` per-page options are also accepted. Returns `{ total, completed, failed, tookMs, results[] }` where each result has `success`, `url`, `result` or `error`.

---

## `POST /v1/crawl`

Start an asynchronous crawl. Returns `202` with a job summary and `Location: /v1/crawl/{id}`.

| Field | Type | Default |
| --- | --- | --- |
| `url` / `urls` | string / array | one required |
| `limit` | integer | `50` |
| `maxDepth` | integer | `2` |
| `sameDomain` | boolean | `true` |
| `allowSubdomains` | boolean | `false` |
| `includePaths` / `excludePaths` | array | none |
| `sitemap` | boolean | `true` |
| `respectRobotsTxt` | boolean | `true` |
| `concurrency` | integer | `5` |
| `delayMs` | integer | `0` |
| `render` | string | `auto` |
| `mode` | string | `clean` |
| `formats` | array | `["markdown"]` |
| `includeLinks` | boolean | `true` |
| `maxCharsPerPage` | integer | none |
| `timeoutMs` | integer | `30000` |
| `retries` | integer | `1` |
| `useCache` | boolean | `true` |

## `GET /v1/crawl/:id`

Query: `page` (default 1), `pageSize` (1..100), `includeContent` (boolean).

Returns job status, progress (`discovered`, `completed`, `failed`, `skipped`, `queued`, `total`), paginated pages, errors and warnings. Without `includeContent`, page Markdown/text/links are omitted.

## `GET /v1/crawl/:id/errors`
Returns failed and robots-blocked URLs for a crawl job. This complements `GET /v1/crawl/:id`; the pages array there contains successfully scraped pages only.

## `DELETE /v1/crawl/:id`
Cancel alias. Identical to `POST /v1/crawl/:id/cancel`.

## `POST /v1/crawl/:id/cancel`

Requests cancellation. Queued jobs become `cancelled` immediately; running jobs abort in-flight requests. Terminal jobs are returned unchanged.

## `GET /v1/crawls?limit=20`

List recent crawl summaries (1..100).

---

## `POST /v1/map`

Discover URLs.

| Field | Type | Default |
| --- | --- | --- |
| `url` | string | required |
| `limit` | integer | `500` |
| `maxDepth` | integer | `2` |
| `includeSubdomains` | boolean | `false` |
| `includeSitemaps` | boolean | `true` |
| `includeLinks` | boolean | `true` |
| `search` | string | none |
| `ignoreQueryParameters` | boolean | `true` |
| `timeoutMs` | integer | `30000` |

Returns `urls[]` with `source` (`seed`, `sitemap`, `link`), `category`, optional `title`/`lastmod`, plus discovered `sitemaps` and warnings.

---

## `POST /v1/search`

| Field | Type | Default |
| --- | --- | --- |
| `query` | string | required |
| `limit` | integer | `10` (max 20) |
| `provider` | string | server default |
| `language` | string | none |
| `country` | string | none |
| `safeSearch` | boolean | `false` |
| `includeDomains` | string[] | none (keep only these hosts or their subdomains) |
| `excludeDomains` | string[] | none (drop these hosts and their subdomains) |

Returns `results[]` with `title`, `url`, `snippet`, `position`, `sourceDomain`, `score` (deterministic lexical relevance in [0,1] — query-term hits in title/snippet, not measured accuracy; provider order preserved), plus `untrusted: true` and a note that results are metadata, not scraped content. URLs are canonicalized (tracking parameters stripped) before de-duplication. When a configured provider fails and the DuckDuckGo fallback answers, `provider` names the provider that actually responded.

---

## `POST /v1/extract`

| Field | Type | Default |
| --- | --- | --- |
| `url` / `urls` | string / array | one required |
| `prompt` | string | none |
| `schema` | JSON Schema | none |
| `mode` | string | `auto` |
| `maxPages` | integer | `1` |
| `includeMetadata` | boolean | `true` |
| `timeoutMs` | integer | `30000` |

At least one of `prompt` or `schema` is required. Results are per URL and include `method` (`json-ld`, `heuristic`, `llm`, `hybrid`, `none`) and warnings. The overall response has `success` and `llmUsed`.

---

## `POST /v1/links`

`{ url, timeoutMs?, render?, respectRobotsTxt?, includeExternal? }`

Returns `total`, `internal`, `external` and classified `links[]`.

## `POST /v1/browser-action`

`{ url, actions: [...], formats?, mode?, timeoutMs?, waitForSelector?, waitForTimeout?, screenshot?, fullPageScreenshot?, scrollToBottom?, maxScrolls?, respectRobotsTxt? }`

Action types: `click` (`selector`), `type` (`selector`, `text`), `press` (`key`), `select` (`selector`, `value`), `hover` (`selector`), `scroll` (`direction`), `wait` (`ms`). Returns a `ScrapeResult` from the rendered page.

## `POST /v1/screenshot`

`{ url, fullPage?, width?, height?, waitForSelector?, waitForTimeout?, timeoutMs?, respectRobotsTxt? }`

Returns `screenshot: { mimeType, base64, width, height, fullPage }`.

## `GET /v1/capabilities`
Returns available providers (search, LLM, browser) with their availability status and current engine. Useful for checking which optional features are configured before making requests.

---
## `GET /v1/health` and `GET /health`

```json
{
  "success": true,
  "data": {
    "status": "ok",
    "version": "0.1.0",
    "uptimeSeconds": 12,
    "storage": "sqlite",
    "browser": { "available": true, "engine": "playwright" },
    "features": {
      "httpScraping": true,
      "browserRendering": true,
      "crawling": true,
      "mapping": true,
      "search": true,
      "structuredExtraction": true,
      "llmExtraction": false,
      "redisQueue": false,
      "caching": true
    }
  }
}
```
