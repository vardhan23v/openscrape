# SDKs

## TypeScript

Package: `@openscrape/sdk` (workspace package; publishable).

```bash
pnpm --filter @openscrape/sdk build
```

```ts
import { OpenScrapeClient, OpenScrapeApiError } from "@openscrape/sdk";

const client = new OpenScrapeClient({
  baseUrl: "http://localhost:3000",
  apiKey: process.env.OPENSCRAPE_API_KEY,
  timeoutMs: 60_000,
});
```

### Methods

| Method | Description |
| --- | --- |
| `scrape(url, options?)` | Scrape one page |
| `crawl(request)` | Start a crawl, returns a job summary |
| `getCrawl(id, options?)` | Crawl status, progress and pages |
| `cancelCrawl(id)` | Request cancellation |
| `waitForCrawl(id, options?)` | Poll until terminal; returns the final status |
| `map(request)` | Discover URLs |
| `search(request)` | Search the web |
| `extract(request)` | Schema/prompt extraction |
| `links(request)` | Extract and classify links |
| `browserAction(request)` | Run browser actions and return a scrape |
| `screenshot(request)` | Capture a PNG (base64) |
| `health()` | Health and capability flags |
| `request(path, init?)` | Escape hatch for custom calls |

### Examples

```ts
const page = await client.scrape("https://example.com", {
  formats: ["markdown", "json"],
  mode: "clean",
  includeLinks: true,
  maxChars: 20_000,
});
console.log(page.markdown, page.engine, page.truncated);

const job = await client.crawl({ url: "https://example.com", limit: 25, maxDepth: 2 });
const result = await client.waitForCrawl(job.id, {
  pollIntervalMs: 750,
  timeoutMs: 120_000,
});
console.log(result.status, result.progress.completed);

const found = await client.search({ query: "web scraping", limit: 5 });
const mapped = await client.map({ url: "https://example.com", search: "docs" });
```

### Errors and timeout

```ts
try {
  await client.scrape("https://example.com", { timeoutMs: 5_000 });
} catch (error) {
  if (error instanceof OpenScrapeApiError) {
    console.error(error.code, error.status, error.retryable, error.details);
  }
}
```

Per-call options: `timeoutMs` and `signal`. The client throws `OpenScrapeApiError` for API errors and network failures (`NETWORK_ERROR`, `TIMEOUT`).

### Types

`packages/sdk-typescript/src/types.ts` re-exports every shared request/result type, so consumers get the same contracts as the API and MCP server.

---

## Python

Location: [`sdks/python`](../sdks/python). No third-party runtime dependencies (standard library only, Python 3.9+).

```bash
pip install ./sdks/python
```

```python
from openscrape import OpenScrape

client = OpenScrape("http://localhost:3000", api_key="optional")

page = client.scrape("https://example.com", formats=["markdown", "json"])
print(page["markdown"], page["engine"])

job = client.crawl("https://example.com", limit=10, max_depth=2)
result = client.wait_for_crawl(job["id"], timeout=120)
print(result["status"], result["progress"])

results = client.search("mcp servers", limit=5)
mapped = client.map("https://example.com", search="docs")
data = client.extract("https://example.com/product", prompt="Extract name and price")
```

The Python client mirrors the REST API, supports per-client timeouts using the standard library, and raises `OpenScrapeError` with `code`, `status` and `details`. See [sdks/python/README.md](../sdks/python/README.md).
