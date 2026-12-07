# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

Production-readiness audit fixes. No public API removals.

### Added

- **PDF text extraction** with page/character limits (`OPENSCRAPE_PDF_MAX_PAGES`, `OPENSCRAPE_PDF_MAX_CHARS`), a parsing time limit (`OPENSCRAPE_PDF_TIMEOUT_MS`), `%PDF-` validation and metadata.
- `redirects` on `ScrapeResult` so agents can see the followed redirect chain.
- LLM extraction retries with exponential backoff for timeouts, HTTP 429 and 5xx (`OPENSCRAPE_LLM_RETRIES`).
- Bounded MCP HTTP sessions with idle expiry and a maximum session count (`OPENSCRAPE_MCP_SESSION_IDLE_MS`, `OPENSCRAPE_MCP_MAX_SESSIONS`).
- Bounded response caches for memory, SQLite and PostgreSQL (`OPENSCRAPE_CACHE_MAX_ENTRIES` is now enforced).
- Restart recovery for the local crawl queue: queued jobs are requeued and interrupted `running` jobs are marked failed.
- Browser WebSocket route guard and origin-keyed host cache.
- Tests for real MCP stdio and Streamable HTTP clients, concurrent MCP sessions, CLI `--api-url`, PDFs, LLM retry/timeout, SQLite restart persistence, Redis/BullMQ, PostgreSQL, pagination, tables, navigation-heavy pages, malformed HTML, redirect chains, duplicate links and infinite scroll.
- Browser traffic now goes through a loopback DNS-pinning forward proxy (`SafeBrowserProxy`) that validates and pins every HTTP request, CONNECT tunnel and WebSocket upgrade.
- MCP HTTP enables SDK DNS-rebinding protection with configurable `OPENSCRAPE_MCP_ALLOWED_HOSTS`/`OPENSCRAPE_MCP_ALLOWED_ORIGINS`.
- `OPENSCRAPE_ALLOW_UNAUTHENTICATED` as an explicit opt-in for an unauthenticated non-loopback listener; API and MCP hosts now default to `127.0.0.1`.
- CI service containers for PostgreSQL and Redis, plus a job that packs every package and installs the tarballs outside the workspace.
- Regression tests for IPv4-in-IPv6 SSRF forms, charset/BOM decoding, cross-origin credential stripping, gzipped sitemaps, crawl cancellation and claims, MCP stdout hygiene, search challenge/fallback/dedupe, extractor selector escaping and browser host allowlisting.

### Changed

- CORS emits no `Access-Control-Allow-Origin` header unless an explicit allowlist contains the request origin.
- Crawl cancellation is sticky, and queue failures/stalls are persisted as terminal failures.
- The release workflow verifies the tag matches the package version before packing and publishing.

### Fixed

- IPv4-compatible and IPv4-translated IPv6 literals could bypass SSRF checks.
- Browser DNS rebinding was possible between Playwright host validation and Chromium's own lookup.
- Caller credentials could leak across cross-origin redirects, and hop-by-hop/framing headers were forwarded.
- Response bodies could abort mid-stream without mapping to a timeout/cancellation error, and charset detection ignored BOMs and meta tags.
- MCP stdio logs could corrupt the JSON-RPC stream by writing to stdout.
- MCP health exposed full capability details without authentication.
- API and MCP servers could start unauthenticated on a public interface; they now fail closed.
- Non-exposed errors could include internal details in their JSON form.
- Simultaneous workers could process the same crawl job; claims are now atomic and cancellation cannot be cleared by a stale write.
- Terminal crawl jobs grew without bound; storage now prunes the oldest beyond `OPENSCRAPE_MAX_CRAWL_JOBS`.
- Sitemap discovery only used the first seed origin, duplicated the seed fetch and resolved relative `<loc>` values against the wrong base.
- Search could return worse-than-empty results on a DuckDuckGo challenge, double-decode result URLs, and did not deduplicate canonical URLs or fall back when an API provider failed.
- Extractor schema keys could break out of CSS attribute selectors, and untrusted markers in page text could close the prompt wrapper.
- `map_website` reported success for a failed seed and queued discovered links at the wrong depth.
- CLI `--api-url` was parsed but ignored; the client now uses it and re-creates itself when the URL changes.
- MCP HTTP transports leaked because sessions were never expired; sessions are now swept, bounded and closed with their server. Unknown or expired session IDs now return `404` instead of creating an untracked transport, and stateless requests close their transport.
- Browser host cache was keyed by hostname, allowing a host allowed on one port to bypass checks on another; it is now keyed by origin.
- Browser shutdown could race with an in-progress launch; `close()` now waits for launch completion.
- Browser requests could open unrestricted WebSockets; they are now validated by the same host/port guards.
- SDK crawl polling left abort listeners attached after normal completion.
- Local queue shutdown did not await in-flight jobs; it now waits with a bounded timeout.
- PostgreSQL `init()` leaked its pool when schema creation failed.
- Port restrictions were skipped for private-network and host-allowlist bypasses; allowed ports now always apply.
- Readability extraction dropped the page title from Markdown; the title is restored when missing.
- Deterministic extraction handled only one level of nested objects; recursion now covers deeper schemas.
- API/MCP startup leaked engines and servers when listen or MCP startup failed.
- Oversized MCP request bodies were not drained cleanly.

## [0.1.0] — 2026-12-02

First public release.

### Added

- **Monorepo** with pnpm workspaces and strict TypeScript.
- **REST API** (Fastify): scrape, crawl, map, search, extract, links, browser actions, screenshots, crawl status/cancel/list, health and generated OpenAPI/Swagger docs.
- **MCP server** with ten tools (`scrape_url`, `crawl_website`, `map_website`, `search_web`, `extract_data`, `get_crawl_status`, `cancel_crawl`, `get_links`, `browser_action`, `take_screenshot`) over stdio and stateful Streamable HTTP with static Bearer auth.
- **CLI** with scrape, crawl, status, cancel, map, search, extract, links, screenshot, health and local `serve`.
- **TypeScript SDK** with typed errors, crawl polling and cancellation; **dependency-free Python SDK**.
- **Scraper**: SSRF-safe Undici HTTP client, robots.txt, redirect re-validation, JS detection, automatic Playwright fallback, Readability + Cheerio + Turndown, metadata/headings/links/images/JSON-LD/tables, Markdown/HTML/text/JSON, full/clean/compact/structured modes, chunking and explicit truncation metadata.
- **Crawler**: bounded BFS, depth/limit/domain/path rules, concurrency, retries, per-domain delays, cancellation and progress; sitemap discovery and site mapping.
- **Extractor**: JSON-LD, deterministic heuristics and optional OpenAI-compatible/Ollama LLM extraction with Ajv validation.
- **Storage**: memory, SQLite via `node:sqlite`, optional PostgreSQL; TTL cache.
- **Queue**: in-process default, optional Redis/BullMQ.
- **Search**: DuckDuckGo (no key), SearXNG, Tavily, Brave and deterministic mock providers.
- **Security**: private-IP/metadata/localhost blocking, IPv4/IPv6 obfuscation handling, DNS-pinned lookup, redirect validation, browser route guards, port allowlists, header-injection checks, size/time limits, API keys, rate limiting and prompt-injection separation.
- **Ops**: Dockerfile, docker compose with optional Postgres/Redis profiles, health endpoints, structured logs.
- **Docs and OSS files**: README, architecture/API/MCP/configuration/security/self-hosting docs, examples, MIT license, contributing, security policy, code of conduct, roadmap, CI and issue/PR templates.
- **Tests**: Vitest suites for SSRF, HTTP scraping, browser rendering, crawling/mapping, extraction/search, REST API, MCP and SDK, using a local fixture server.
