# CLI

The CLI is a thin client over the REST API. Start the API first (`pnpm dev` or `openscrape serve`), or point the CLI at a remote instance.

```bash
pnpm --filter @openscrape/cli build
alias openscrape="node $PWD/apps/cli/dist/index.js"
```

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENSCRAPE_API_URL` | `http://localhost:3000` | API base URL |
| `OPENSCRAPE_API_KEY` | none | Bearer key |

Global flags: `--json` (machine-readable output), `--api-url <url>`.

## Commands

### `openscrape scrape <url>`

```bash
openscrape scrape https://example.com
openscrape scrape https://example.com --format markdown --mode clean
openscrape scrape https://example.com --format text --max-chars 3000
openscrape scrape https://example.com --render browser --no-main-content
openscrape scrape https://example.com --json
```

Human output prints content on stdout and a small metadata block (`source`, `engine`, `status`, cache, warnings) on stderr, so `openscrape scrape ... > page.md` stays clean.

### `openscrape crawl <url>`

```bash
openscrape crawl https://example.com --limit 20 --max-depth 2
openscrape crawl https://example.com --limit 20 --wait --content
openscrape crawl https://example.com --json
```

`--wait` polls until the job reaches a terminal state. `--content` includes page content in the printed output.

### `openscrape status <jobId>`

```bash
openscrape status crawl_abc123
openscrape status crawl_abc123 --content --page-size 100
```

### `openscrape cancel <jobId>`

```bash
openscrape cancel crawl_abc123
```

### `openscrape map <url>`

```bash
openscrape map https://example.com --search blog --limit 200
openscrape map https://example.com --no-sitemaps --json
```

### `openscrape search <query>`

```bash
openscrape search "mcp servers" --limit 5
openscrape search "typescript scraping" --provider duckduckgo --json
```

### `openscrape extract <url>`

```bash
openscrape extract https://example.com/product \
  --prompt "Extract product name, price and availability"

openscrape extract https://example.com/product \
  --schema ./schema.json \
  --mode deterministic \
  --json
```

### `openscrape links <url>`

```bash
openscrape links https://example.com --external
```

### `openscrape screenshot <url>`

```bash
openscrape screenshot https://example.com --out page.png
openscrape screenshot https://example.com --out full.png --full-page
```

### `openscrape health`

```bash
openscrape health
openscrape health --json
```

### `openscrape serve`

Starts a local API from the CLI package (useful for a single install).

```bash
openscrape serve                    # API on :3000
openscrape serve --port 8080
openscrape serve --mcp              # also start MCP HTTP on :3333
```

Flags map to `OPENSCRAPE_*` environment variables; see [configuration.md](configuration.md).

## Exit codes

- `0` success
- `1` request, validation, network or API error

Errors print as `Error [CODE]: message` with details, and the CLI suggests starting the API on network failures.
