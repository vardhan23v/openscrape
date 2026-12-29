# Roadmap

This roadmap is directional, not a commitment. Priorities are informed by bug reports and pull requests.

## 0.1.x — hardening

- [x] Redis queue and PostgreSQL storage in CI (testcontainers or service containers).
- [x] SQLite and in-memory storage covered by tests.
- [ ] Browser isolation profile and per-host egress policy documentation.
- [x] Structured extraction: typed product/article/job-posting entities with provenance, span-aware tables, code language fences, PDF page selection (Phase 1 core intelligence, `feat/phase-1-core-intelligence`).
- [x] Provider registry + normalized Document projection + task orchestration seam (Phase 2, `feat/phase-2-provider-document-architecture`); see docs/providers.md.
- [ ] Search provider health checks and automatic fallback.
- [ ] OpenAPI request/response examples generated from schemas.
- [ ] Export crawl results as JSONL/CSV/Parquet.
- [ ] Configurable robots.txt fail-open/fail-closed policy.

## 0.2 — developer experience

- [ ] Official `@openscrape/sdk` release on npm and `openscrape` on PyPI.
- [ ] `create-openscrape` project template.
- [x] MCP prompts/resources, not just tools (`openscrape://tools`, `openscrape://capabilities`, `scrape-and-summarize` prompt).
- [ ] OAuth 2.1 for MCP HTTP with dynamic client registration.
- [ ] Webhook callbacks on crawl completion (`webhookUrl`).
- [ ] Schedules: periodic crawls with diffing and change alerts.
- [ ] Page-level caching headers (`ETag`, `Last-Modified`) and conditional re-crawls.

## 0.3 — scale

- [ ] Distributed crawl coordinator with Redis/BullMQ (progress, dedupe, leases).
- [ ] S3-compatible blob storage for large pages and screenshots.
- [ ] OpenTelemetry traces and Prometheus metrics.
- [ ] Multi-tenant keys, quotas and per-tenant storage isolation.
- [ ] Horizontal browser workers separate from API processes.

## Later

- PDF and office document parsing (text + tables).
- Screenshot diffing and visual change detection.
- JavaScript-rendered site mapping without full page extraction.
- Pluggable extraction providers (local models, cloud providers).
- Managed cloud offering (optional; the OSS core stays self-hostable).

## Non-goals

- Building a search engine index.
- Browser automation that evades anti-bot protections or CAPTCHAs.
- Scraping content in violation of applicable law or a site's explicit terms.
