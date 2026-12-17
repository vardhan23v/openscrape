# Universal integrations

OpenScrape is **one engine, every agent**: a single core scraping
implementation (`packages/{scraper,browser,crawler,extractor,shared}` +
`packages/core` orchestration) exposed through independent interfaces.
No interface duplicates scraping logic.

```text
                    OpenScrape Core
                          |
          +---------------+---------------+
          |               |               |
       MCP Server      REST API          CLI
          |               |               |
    MCP-compatible    Any HTTP       Scripts / CI
       clients        application
                          |
                    Official SDKs
                          |
                +---------+---------+
                |         |         |
             Python   TypeScript  Framework adapters
```

## Compatibility matrix

“Verified” means exercised by this repo’s automated tests or a live local
run. “Example” means a runnable example is provided but the framework
itself is not a repo dependency, so it is syntax-checked only.

| Platform / interface | Status | Notes |
| --- | --- | --- |
| MCP over stdio (OpenCode) | **Verified** | `opencode mcp add …`, 13 tools; integration + stdio tests |
| MCP over stdio (Claude Code, Claude Desktop, Cursor, Windsurf, Cline) | **Verified config format** | Same stdio server; copy-paste configs in [`examples/mcp`](../examples/mcp) |
| MCP Streamable HTTP (loopback) | **Verified** | Stateless, no auth; `OPENSCRAPE_MCP_TRANSPORT=http` |
| ChatGPT (remote MCP plugin) | **Verified locally** | Via `pnpm chatgpt:mcp` tunnel script; plugin registration is manual in ChatGPT (URL must be updated when the tunnel restarts) |
| REST API (`apps/api`) | **Verified** | `/v1/scrape`, `/v1/batch/scrape` (+ `/v1/batch-scrape` alias), `/v1/crawl`, `/v1/extract`, `/v1/metadata`, `/v1/sitemap`, `/v1/screenshot`, `/v1/health`, `/v1/ready`, `/openapi.json` + Swagger UI at `/docs`; tests in `tests/integration/api*.test.ts` |
| TypeScript SDK (`@openscrape/sdk`) | **Verified** | `scrapeUrl`, `batchScrape`, `crawlWebsite`, `extractStructured`, `extractMetadata`, `captureScreenshot`, `getSitemap` (+ legacy names); tests in `tests/integration/sdk.test.ts` |
| Python SDK (`openscrape`) | **Verified** | Equivalent methods (`scrape_url`, `crawl_website`, `metadata`, `sitemap`, …); tests in `sdks/python/tests` (`pnpm test:python`) |
| CLI | **Verified** | `scrape`, `batch`, `crawl`, `status`, `cancel`, `map`, `search`, `extract`, `links`, `metadata`, `sitemap`, `screenshot`, `health`; tests in `tests/integration/cli.test.ts` |
| LangChain | Example provided | `examples/agent/langchain-tool.ts` (TypeScript), `examples/frameworks/langchain.py` |
| CrewAI | Example provided | `examples/frameworks/crewai.py` (syntax-checked only) |
| LlamaIndex | Example provided | `examples/frameworks/llama_index.py` (syntax-checked only) |
| AutoGen | Example provided | `examples/frameworks/autogen.py` (syntax-checked only) |
| Google ADK | Example provided | `examples/frameworks/google_adk.py` (syntax-checked only) |
| Docker (REST API) | **Verified in CI** | `docker/Dockerfile` + `docker-compose.yml`; CI builds the image |
| Docker (MCP stdio, registries) | Prepared | Root `Dockerfile` runs the MCP server for Glama/registry introspection |

## Quick starts

### MCP (any compatible agent)

```bash
pnpm install && pnpm build && pnpm playwright:install
opencode mcp add openscrape --global -- node /absolute/path/to/openscrape/apps/mcp-server/dist/index.js
```

See [mcp.md](mcp.md) for per-client configs (Claude Desktop/Code, Cursor,
Windsurf, Cline, ChatGPT).

### REST API

```bash
pnpm dev   # http://localhost:3000, Swagger UI at /docs, spec at /openapi.json
curl -s localhost:3000/v1/scrape \
  -H 'content-type: application/json' \
  -d '{"url":"https://example.com","formats":["markdown"]}'
```

### TypeScript SDK

```ts
import { OpenScrapeClient } from "@openscrape/sdk";

const client = new OpenScrapeClient({ baseUrl: "http://localhost:3000" });
const page = await client.scrapeUrl("https://example.com");
console.log(page.markdown);
```

### Python SDK

```python
from openscrape import OpenScrape

client = OpenScrape("http://localhost:3000")
page = client.scrape_url("https://example.com")
print(page["markdown"])
```

### CLI

```bash
openscrape scrape https://example.com
openscrape metadata https://example.com
openscrape sitemap https://example.com --limit 50
openscrape screenshot https://example.com --full-page -o shot.png
```

## Authentication & deployment

- **MCP stdio / SDKs / CLI against a local API:** no keys required.
- **REST API:** loopback by default for local dev; set
  `OPENSCRAPE_API_KEYS` before exposing an instance (Bearer or
  `x-api-key`), enable rate limits, and put it behind your own
  TLS/reverse proxy. Never expose an unauthenticated public scraping
  endpoint. See [security.md](security.md) and
  [self-hosting.md](self-hosting.md).
- **MCP HTTP transport:** loopback-only, unauthenticated by design —
  tunnel or proxy it yourself for remote clients (see the ChatGPT
  script's warnings in [mcp.md](mcp.md#chatgpt-optional-separate)).

## Notes on verification

Framework examples under `examples/frameworks/` are intentionally thin
wrappers over the Python SDK and are only syntax-checked in CI
(`py_compile`); the frameworks themselves are not dependencies of this
repo. If you run one successfully against a newer framework release and
spot API drift, a PR fixing the example is very welcome.
