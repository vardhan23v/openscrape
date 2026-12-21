# Technical Overview

## Architecture

TypeScript monorepo (pnpm workspaces), one engine behind four
transports (architecture detail: `docs/internal/ARCHITECTURE.md`,
provider/Document design: `docs/providers.md`):

```
apps/{api, mcp-server, cli, web}
  -> packages/core (orchestration, provider registry, Document)
     -> scraper | crawler | extractor | browser | storage | config
        -> shared (types, schemas, SSRF/URL policy)
```

- **Fetch**: guarded HTTP client (DNS-rebinding-safe, redirect
  re-validation, byte caps) → Playwright Chromium only when a page
  needs JavaScript (local egress proxy applies the same policy).
- **Extraction**: Readability + JSON-LD/microdata + deterministic
  heuristics; typed entities with per-field provenance; optional LLM
  providers exist but are never required (MCP server is LLM-free).
- **Stateless**: stdio MCP stores nothing; REST crawl jobs (the only
  persisted state) are opt-in via the API app, SQLite/PG/Redis behind
  config, never mandatory for MCP use.

## Quality gates (measured 2026-12-20)

- `pnpm typecheck` clean; `pnpm lint` clean (2 pre-existing warnings);
  **266 local tests passing** on the Phase 2 stack before review fixes (unit/integration/security/contract), fixture
  local (no network dependence); smoke 9/9; extraction eval 34/34;
  Python SDK tests 9/9.
- Benchmarks are fixture-local and published with methodology
  (`docs/performance.md`); no competitor comparisons are claimed.
- Startup: MCP stdio ~310 ms warm; browser render ~570 ms steady-state.

## Dependencies

Workspace-internal packages + a small set of OSS libraries (Playwright,
Fastify, cheerio, zod, ajv). **No new dependencies were added in
Phases 1–2** (verified: no package.json/lockfile changes). Python SDK
is dependency-free (stdlib only).

## Compatibility

Additive-only changes in Phases 1–2; existing MCP tool names/schemas,
REST routes, CLI, and SDK contracts preserved (capabilities projection
pinned by contract tests).
