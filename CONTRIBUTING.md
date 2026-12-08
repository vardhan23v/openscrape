# Contributing to OpenScrape

Thanks for helping build OpenScrape. This document covers the development workflow, coding standards and pull request expectations.

## Prerequisites

- Node.js **>= 22.5** (required for the built-in `node:sqlite`)
- pnpm **>= 9** (`corepack enable` is the easiest way to get it)
- Chromium for browser tests: `pnpm playwright:install`

## Setup

```bash
git clone https://github.com/vardhan23v/openscrape.git
cd openscrape
pnpm install
pnpm playwright:install
pnpm typecheck
pnpm test
pnpm build
```

## Repository layout

| Path | Purpose |
| --- | --- |
| `apps/api` | Fastify REST API |
| `apps/mcp-server` | MCP server (stdio + Streamable HTTP) |
| `apps/cli` | Commander CLI |
| `apps/web` | Marketing site and docs portal |
| `packages/shared` | Types, Zod schemas, errors, URL/SSRF utilities |
| `packages/config` | Environment config and logging |
| `packages/browser` | Playwright manager |
| `packages/scraper` | HTTP client, robots, HTML extraction |
| `packages/crawler` | Crawler, sitemaps, mapping |
| `packages/extractor` | JSON-LD/heuristic/LLM extraction |
| `packages/storage` | Memory, SQLite, PostgreSQL adapters |
| `packages/core` | Orchestration, jobs, search |
| `packages/sdk-typescript` | TypeScript SDK |
| `sdks/python` | Python SDK |
| `tests` | Unit, integration and security tests |

## Development loop

```bash
pnpm dev                 # REST API with watch mode
pnpm dev:mcp             # MCP server over stdio
pnpm dev:cli -- health   # CLI against a running API
pnpm test:watch
```

Run a single test file:

```bash
pnpm vitest run tests/integration/scraper.test.ts
```

## Before opening a PR

Run all four:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

All must pass. CI runs the same commands on Linux and macOS.

## Coding guidelines

- **TypeScript strict mode.** Avoid `any`; prefer `unknown` plus narrowing.
- **Validate at the edge.** Every external input (REST body, MCP args, CLI flags, env) goes through Zod or an explicit parser.
- **Keep transports thin.** Capability logic belongs in `packages/core` or the capability packages, not in `apps/*`.
- **Never silently truncate or drop data.** Return metadata (`truncated`, `truncatedAt`, warnings) instead.
- **Treat web content as untrusted.** Keep `untrusted: true` on content-bearing responses.
- **Security regressions are release blockers.** SSRF, redirect and browser route-guard behavior must stay covered by tests.
- **Match the surrounding style.** ESM imports, `.js` extensions in relative imports, named exports, small modules.
- **Add tests with behavior changes.** Use the local fixture server in `tests/fixtures/server.ts`; do not depend on the public internet.

## Adding a capability

1. Add request/result types in `packages/shared/src/types.ts`.
2. Add a Zod schema and defaults in `packages/shared/src/schemas.ts`.
3. Implement the capability in the relevant package, orchestrated from `packages/core`.
4. Expose it through the API, MCP server, CLI and SDK.
5. Document it in `docs/` and `README.md`.
6. Add integration and (if relevant) security tests.

If a new MCP tool is added, update `EXPECTED_MCP_TOOLS` in `scripts/smoke.mjs`, the tool-count assertion in `tests/integration/mcp.test.ts`, and the tables in the README/docs. Avoid renaming existing tool names.

## Commit messages

Conventional prefixes are preferred:

```
feat(api): add crawl listing endpoint
fix(ssrf): re-validate every redirect hop
docs(mcp): document stdio config for Cursor
test(extractor): cover per-page failures
chore(deps): bump fastify
```

Keep commits focused. Explain *why* in the body when the change is non-obvious.

## Pull requests

- Describe the problem, the change and how it was tested.
- Link related issues.
- Include test output for behavior changes, especially security-sensitive ones.
- Do not include generated `dist/`, `.openscrape/` data or secrets.

## Reporting bugs and security issues

- Functional bugs: open a GitHub issue with the bug template.
- Vulnerabilities: **do not open a public issue.** Follow [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your contributions are licensed under the MIT License.
