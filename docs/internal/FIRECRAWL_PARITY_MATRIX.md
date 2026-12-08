# Firecrawl Parity Matrix

**Purpose:** compare Firecrawl's documented capabilities with OpenScrape's
*verified* implementation, and state honestly what is self-hostable, what is
Cloud-only, and what requires an external paid provider.

**Method:** Firecrawl claims are taken from its official documentation (sources
in §7). OpenScrape claims are taken from source code and executed tests, as
recorded in `AUDIT_REPORT.md`.

**Status legend**

| Status | Meaning |
| --- | --- |
| ✅ Parity | OpenScrape implements the capability with equivalent user-facing behavior, verified by tests |
| 🟡 Partial | Implemented but narrower (fewer options, different names, or no async/webhook path) |
| ❌ Absent | Not implemented |
| ☁️ Cloud-only | Firecrawl ships it through Cloud/paid services; not part of the default self-hosted stack |
| 🔌 Provider | Implementable independently but requires an external service (LLM, proxy, data provider) |
| — | Not a goal (out of scope by design) |

> **Critical honesty note.** Firecrawl’s own self-hosting guide states that the
> default Compose stack covers **scrape, crawl, map and search**, with Fetch and
> Playwright included. Screenshots, page actions, Agent, Browser, Interact,
> Alexandria, and specialized product/menu/audio/video formats are **not** in
> the default stack. Any “Firecrawl parity” claim must be scoped to that core.

---

## 1. Scrape

| Capability | Firecrawl | OpenScrape | Status | Notes / evidence |
| --- | --- | --- | --- | --- |
| Scrape a URL to Markdown | Yes | Yes | ✅ | `packages/scraper/src/html.ts`; scraper suite |
| Clean main-content extraction | `onlyMainContent` | `onlyMainContent`, `mode=clean` | ✅ | Readability + heuristics |
| HTML output | `html` | `html` | ✅ | Cleaned HTML |
| Raw HTML output | `rawHtml` | — | ❌ | Add deterministic format |
| Raw Base64 body | `rawBase64` | — | ❌ | Add deterministic format |
| Plain text | Not a named format | `text` | ✅ | OpenScrape extra |
| Structured JSON | `json` with schema/prompt | `/v1/extract`, `json` format | 🟡 | Deterministic + optional LLM; no inline schema JSON format in scrape |
| Summary format | `summary` | — | ❌ | LLM-backed; needs provider |
| Question / query format | `question` / `query` | — | ❌ | LLM-backed; needs provider |
| Highlights format | `highlights` | — | ❌ | LLM-backed; needs provider |
| Links format | `links` | `links` (top-level + `includeLinks`) | ✅ | Link metadata |
| Images format | `images` | `images` (top-level + `includeImages`) | 🟡 | Extraction exists; not a selectable output format |
| Screenshot | `screenshot` (Cloud default; needs Fire-engine self-host) | `screenshot` via `/v1/screenshot`, scrape flag | ✅/🟡 | Works with Playwright here; Firecrawl self-host needs an extra service |
| Full-page screenshot | Yes | Yes | ✅ | Browser suite |
| Page actions (click/type/wait/…) | `actions` (Cloud/Fire-engine) | `actions` | ✅ | OpenScrape supports natively; better self-host story |
| PDF/doc parsing | Yes (`/scrape` + `/parse`) | PDF text extraction | 🟡 | Text only; no OCR/tables/office docs; no `/parse` for local files |
| JavaScript rendering | Playwright | Playwright fallback | ✅ | Auto/HTTP/browser modes |
| Custom headers | Yes | Yes (sanitized) | ✅ | Hop-by-hop blocked |
| Wait conditions | `waitFor` | `waitForSelector`, `waitForTimeout` | ✅ | |
| Location / language | `location` (proxy-backed) | `locale` only | 🟡 | No geo proxy |
| Proxy selection | `proxy: basic/stealth/auto` | — | 🔌 | Bring-your-own proxy not yet exposed |
| Cache window | `maxAge`, `storeInCache`, `minAge` | `cache`, `cacheTtlSeconds` | 🟡 | No maxAge/store/minAge semantics or cache-only 404 |
| PII redaction | `redactPII` | — | ❌ | Deterministic redactor is feasible |
| Prompt-injection check | `checkPromptInjection` | Untrusted-content wrappers | 🟡 | Flags untrusted content; no injection classifier |
| Batch scrape | `POST /batch/scrape` (async job) | `POST /v1/batch/scrape` (sync) | 🟡 | Bounded concurrency, per-item failure, 50-URL cap; `/v2/batch/scrape` returns an explicit 501 rather than faking async semantics |
| Change tracking | `changeTracking` (diff/git-diff) | `changeTracking` (deterministic diff + snapshot) | 🟡 | Implemented diff and snapshot hash; no LLM `git-diff` mode or meaningful-change judgement |
| Branding extraction | `branding` | — | ❌ | Deterministic CSS/meta analysis is feasible |
| Product extraction | `product` | — | ❌/🔌 | Upstream needs a dedicated service; deterministic JSON-LD path feasible |
| Audio / video extraction | `audio`, `video` | — | ☁️/🔌 | Signed storage + media tooling; out of core scope |
| Alexandria data tools | `alexandria` | — | ☁️ | Cloud marketplace, explicitly not self-hosted |

---

## 2. Crawl

| Capability | Firecrawl | OpenScrape | Status | Notes / evidence |
| --- | --- | --- | --- | --- |
| Async crawl with job ID | Yes | Yes | ✅ | `POST /v1/crawl` → 202 |
| Poll status | Yes | Yes | ✅ | `GET /v1/crawl/:id` |
| Status alias endpoint | `GET /crawl/{id}` | `GET /v1/crawl/:id/status` | ✅ | Alias over the same status result |
| Cancel crawl | Yes | `POST /cancel`, `DELETE /v1/crawl/:id` | ✅ | Both surfaces |
| Crawl errors endpoint | `GET /crawl/{id}/errors` | `GET /v1/crawl/:id/errors` | ✅ | Separate `errors[]` and `robotsBlocked[]` |
| Sitemap include/skip/only | Yes | Boolean `sitemap` | 🟡 | Add tri-state mode |
| Depth limit | `maxDiscoveryDepth` | `maxDepth` | ✅ | |
| Page limit | default 10,000 | default 50, max 1,000 | 🟡 | Conservative defaults; configurable |
| Include/exclude path regex | RE2, pathname or full URL | String patterns | 🟡 | Need explicit RE2-safe validation + full-URL mode |
| Same-domain scoping | Children only by default; `crawlEntireDomain` | `sameDomain` | 🟡 | No sibling/parent semantics |
| Subdomains | `allowSubdomains` | `allowSubdomains` | ✅ | |
| External links | `allowExternalLinks` (one hop) | — | ❌ | |
| Ignore query params | `ignoreQueryParameters` | Map supports it; crawl not exposed | 🟡 | |
| Concurrency | `maxConcurrency` | `concurrency` | ✅ | |
| Delay | `delay` | `delayMs` | ✅ | |
| Per-domain rate limit | Provider/plan | Per-domain limiter | ✅ | OpenScrape strength |
| Robots.txt | Yes (Enterprise can ignore) | Yes (configurable respect) | ✅ | No “ignore” escape hatch; safer default |
| Retries | Yes | `retries` with backoff | ✅ | |
| Deduplication | Yes | Normalized URL set | ✅ | Per process |
| Persistent job state | 24h results (Cloud) | SQLite/Postgres persistence + retention | ✅ | Configurable retention |
| Restart recovery | Managed | Requeue/fail reconcile | ✅ | `recoverCrawls`, recovery tests |
| Distributed frontier | Managed workers | Queue distributes jobs only | 🟡 | Frontier is per-process |
| Crawl webhooks | `started`, `page`, `completed` + HMAC | `crawl.started`, `crawl.page`, `crawl.completed` + HMAC | ✅ | Per-crawl URL, signed with `X-Firecrawl-Signature`, retries and delivery log |
| Natural-language crawl options | `prompt` | — | ☁️/🔌 | LLM-backed |
| Result paging (`next`, 10MB) | Yes | `page`/`pageSize` | 🟡 | Different paging model |

---

## 3. Map

| Capability | Firecrawl | OpenScrape | Status | Notes |
| --- | --- | --- | --- | --- |
| URL discovery | Yes | Yes | ✅ | `packages/crawler/src/map.ts` |
| Sitemap parsing | Yes | Yes | ✅ | `sitemap.ts` |
| `sitemap` mode (`include/skip/only`) | Yes | `includeSitemaps` boolean | 🟡 | Add tri-state |
| Search/filter URLs | `search` | `search` | ✅ | |
| Subdomains | `includeSubdomains` | `includeSubdomains` | ✅ | |
| Ignore query params | Yes | Yes | ✅ | |
| Titles/descriptions | Optional | Titles where available | 🟡 | Not always populated |
| Limit | Yes | Yes (max 5,000) | ✅ | |

---

## 4. Search

| Capability | Firecrawl | OpenScrape | Status | Notes |
| --- | --- | --- | --- | --- |
| Web search | Yes | Yes | ✅ | DDG/SearXNG/Brave/Tavily/mock |
| Provider abstraction | Managed | Interface + config | ✅ | OpenScrape supports self-hosted SearXNG |
| Keyless default | Keyless quota (Cloud) | DuckDuckGo HTML (best-effort) | 🟡 | Fragile by nature; documented |
| Search result metadata | title/description/url/position | title/snippet/url | 🟡 | No position field |
| Sources: web/news/images | Yes | web only | 🟡 | Add later |
| Categories (research/pdf/developer/gov) | Yes | — | ☁️ | Index-backed |
| Domain filters | `includeDomains`/`excludeDomains` | — | ❌ | Feasible via query operators |
| Time filter `tbs` | Yes | — | ❌ | Provider-dependent |
| Location | Yes | `country` hint | 🟡 | |
| Scrape results in one call | `scrapeOptions` | `scrapeOptions` + `scrapeLimit` | ✅ | Top-N results scraped; per-result failures surface as warnings |
| Result limits | up to 100 | up to 20 | 🟡 | Configurable |
| Deduplication | Yes | URL-normalized dedupe | ✅ | |
| Highlights by default | Yes | — | ❌ | LLM-backed |
| Search feedback endpoint | Yes | — | ☁️ | Product telemetry |

---

## 5. Extract

| Capability | Firecrawl | OpenScrape | Status | Notes |
| --- | --- | --- | --- | --- |
| Schema-based JSON extraction | Yes | Yes | ✅ | Zod-validated JSON Schema |
| Prompt-only extraction | Yes | Yes (LLM) | ✅ | Optional provider |
| Deterministic extraction without LLM | `product` only (service) | JSON-LD + heuristics | ✅ | OpenScrape strength for articles |
| CSS selectors | Via actions/JSON | Heuristic selectors | 🟡 | No user-supplied selector map |
| XPath selectors | Not first-class | — | — | |
| Table extraction | Partial | Markdown/GFM preserves tables | 🟡 | No structured table API |
| Local models | Ollama | Ollama | ✅ | Config |
| OpenAI-compatible | Yes | Yes | ✅ | Config |
| Retries/schema repair | Yes | Yes | ✅ | `llm.test.ts` |
| Multi-page extraction | Batch | `urls` + `maxPages` | ✅ | |

---

## 6. Interfaces & operations

| Capability | Firecrawl | OpenScrape | Status | Notes |
| --- | --- | --- | --- | --- |
| REST API | `/v2/*` | `/v1/*` + `/v2` adapter | ✅/🟡 | `/v2` covers scrape, crawl lifecycle, errors, map and search; async v2 batch scrape is intentionally 501 |
| OpenAPI docs | Yes | `/openapi.json`, `/docs` | ✅ | |
| MCP stdio | Yes | Yes | ✅ | |
| MCP Streamable HTTP | Yes | Yes | ✅ | Stateful sessions |
| MCP tool names | `firecrawl_*` | Native tools + `firecrawl_*` aliases | ✅ | Aliases share the same handlers |
| MCP batch/screenshot/capabilities | Yes | `batch_scrape`, `take_screenshot`, `get_capabilities` | ✅ | Batch and capabilities added; `take_screenshot` already existed |
| CLI | Yes | Yes | 🟡 | Core commands; no monitor/agent |
| TypeScript SDK | Yes | Yes | ✅ | |
| Python SDK | Yes | Yes | ✅ | |
| Health endpoint | Yes | Yes | ✅ | |
| Readiness endpoint | `/health/readiness` | `/v1/ready`, `/ready` | ✅ | Checks storage and queue, 503 when degraded |
| Capabilities endpoint | Partial | `/v1/capabilities` | ✅ | Features, providers, formats and limits |
| Version endpoint | CLI `version` | `/v1/version` | ✅ | Name, version, API version, Node version |
| Auth | API keys / DB auth | Bearer / `x-api-key` | ✅ | Static keys only |
| OAuth for MCP | Yes | — | ❌ | Roadmap |
| Rate limiting | Plan-based | In-memory per instance | 🟡 | Not distributed |
| Metrics/traces | Managed dashboard | Logs only | 🟡 | Roadmap |
| Docker Compose | Yes | Yes (unverified locally) | 🟡 | Needs execution proof |
| Non-root container | Documented guidance | `pwuser` | ✅ | Dockerfile |
| Durable queue | Postgres default; optional FoundationDB | Local / Redis | 🟡 | Add Postgres queue |
| Webhooks | Yes + HMAC | — | ❌ | Planned |
| Monitoring/schedules | Yes | — | ❌ | Planned |

---

## 7. Cloud-only and provider-dependent boundaries

Based on Firecrawl’s self-hosting and open-source-vs-cloud docs:

### Included in Firecrawl’s default self-hosted stack
Core scrape, crawl, map, search; Fetch and Playwright processing.

### Requires extra configuration when self-hosting Firecrawl
LLM-backed formats (OpenAI-compatible or Ollama); Fire-engine/anti-bot;
screenshots and page actions (reportedly require Fire-engine in the default
stack). Product/audio/video formats need service URLs.

### Cloud-only in Firecrawl
Agent, Browser, Interact, Alexandria data providers, managed dashboards,
enhanced proxies, enterprise controls, Slack notifications, some indexes
(research/developer/gov), and product-level monitoring UI.

### What OpenScrape can implement independently and for free
Scrape/crawl/map/search core; Markdown/HTML/text/JSON; screenshots and page
actions via Playwright; deterministic extraction; batch scrape; crawl errors;
webhooks; readiness/capabilities/version; `/v2` adapter; change tracking with
snapshots and diffs; PII redaction; CSV/JSONL export. LLM-backed formats are
implementable with a user-supplied provider, never required for core scraping.

### What OpenScrape should not claim without a provider
`summary`, `question`, `highlights`, LLM `json` without a model, natural-language
crawl prompts, “meaningful change” judging, and any hosted-index search.

---

## 8. Sources (Firecrawl documentation, accessed 2026-12-07)

- Scrape: <https://docs.firecrawl.dev/features/scrape>
- Crawl: <https://docs.firecrawl.dev/features/crawl>
- Search: <https://docs.firecrawl.dev/features/search>
- Monitoring: <https://docs.firecrawl.dev/features/monitoring>
- Self-hosting: <https://docs.firecrawl.dev/contributing/self-host>
- Open source vs Cloud: <https://docs.firecrawl.dev/contributing/open-source-or-cloud>
- Webhooks overview: <https://docs.firecrawl.dev/webhooks/overview>
- MCP server: <https://docs.firecrawl.dev/mcp-server>
- CLI: <https://docs.firecrawl.dev/sdks/cli>

---

## 9. Current parity scorecard

| Domain | Weight | OpenScrape coverage |
| --- | --- | --- |
| Core scrape (self-hostable) | 25% | ~80% |
| Crawl lifecycle | 20% | ~75% |
| Map | 10% | ~85% |
| Search | 15% | ~65% |
| Extract | 10% | ~80% |
| Interfaces (REST/MCP/CLI/SDK) | 10% | ~90% |
| Operations (webhooks, readiness, metrics) | 10% | ~60% |

These are **engineering estimates from the matrix above, not benchmarks**.
They must not be presented as measured parity. After Phase 6 the expected core
coverage rises materially; the table will be updated with evidence, not intent.
