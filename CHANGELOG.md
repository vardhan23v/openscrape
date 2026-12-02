# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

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
