# Project Impact

## What OpenScrape does

AI agents (Claude Code, Cursor, OpenCode, ChatGPT via MCP, and any
MCP client) need reliable, structured access to public web content
without paid scraping APIs, API keys, or hosted infrastructure.
OpenScrape provides that locally: HTTP-first fetching with optional
local Chromium rendering, deterministic extraction (no LLM required),
and strict SSRF protections — stateless, storing nothing.

## Capabilities (verified by tests, 2026-12-20)

- 14 MCP tools: scrape, batch scrape, crawl, structured extraction
  (schema or typed product/article/job entities with provenance),
  sitemap, metadata, links, outline, robots.txt, URL inspection,
  forms (described, never submitted), media, YouTube Trending,
  screenshots.
- REST API (`/v1/*` + Firecrawl-compatible `/v2`), CLI, TypeScript SDK,
  dependency-free Python SDK.
- Extraction quality harness: 34 fixture checks (0 missing fields, 0
  duplicates, 0 invalid URLs on the fixture corpus — not a real-world
  accuracy claim).
- Provider registry + normalized Document projection (Phase 2).

## Who uses it today (honest)

- The maintainer, for daily agent workflows.
- Public website visitors at openscrape-two.vercel.app.
- **No measurable downstream adoption yet** (0 dependent repos/packages;
  packages unpublished). Impact today is potential, not proven —
  distribution is the next milestone (see ADOPTION_METRICS.md).

## Why it matters

Web access is table stakes for useful AI agents, but the dominant
solutions are paid APIs (per-page pricing) or heavyweight hosted
services. A free, local-first, keyless, SSRF-safe alternative lowers
the barrier for open-source agent ecosystems specifically — the same
ecosystem Anthropic's program supports.
