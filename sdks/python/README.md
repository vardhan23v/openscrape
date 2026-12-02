# OpenScrape Python SDK

Dependency-free Python client for the OpenScrape REST API. Requires Python 3.9+ and a running OpenScrape instance.

```bash
pip install ./sdks/python
```

```python
from openscrape import OpenScrape, OpenScrapeError

client = OpenScrape("http://localhost:3000", api_key="optional")

page = client.scrape("https://example.com", formats=["markdown"], include_links=True)
print(page["markdown"])

job = client.crawl("https://example.com", limit=10, max_depth=2)
result = client.wait_for_crawl(job["id"], timeout=120)
print(result["status"], result["progress"])

for item in client.search("mcp servers", limit=5)["results"]:
    print(item["title"], item["url"])

mapped = client.map("https://example.com", search="docs")
extracted = client.extract(
    "https://example.com/product",
    prompt="Extract product name, price and availability",
)
```

## Methods

| Method | REST |
| --- | --- |
| `scrape(url, **options)` | `POST /v1/scrape` |
| `crawl(url, **options)` | `POST /v1/crawl` |
| `get_crawl_status(id, ...)` | `GET /v1/crawl/:id` |
| `cancel_crawl(id)` | `POST /v1/crawl/:id/cancel` |
| `list_crawls(limit)` | `GET /v1/crawls` |
| `wait_for_crawl(id, ...)` | polling helper |
| `map(url, **options)` | `POST /v1/map` |
| `search(query, **options)` | `POST /v1/search` |
| `extract(url, **options)` | `POST /v1/extract` |
| `links(url, **options)` | `POST /v1/links` |
| `browser_action(url, actions, **options)` | `POST /v1/browser-action` |
| `screenshot(url, **options)` | `POST /v1/screenshot` |
| `health()` | `GET /v1/health` |

Keyword arguments are merged into the request body using the API's camelCase field names (for example `max_chars` is **not** translated; use `maxChars`). Pagination helpers use snake_case (`page_size`, `include_content`).

## Errors

```python
try:
    client.scrape("http://127.0.0.1/private")
except OpenScrapeError as error:
    print(error.code, error.status, error.retryable, error.details)
```

Network failures raise `code="NETWORK_ERROR"`; timeouts raise `code="TIMEOUT"` with `retryable=True`. API errors preserve the server's `code`, `status`, `details` and `retryable`.

## Tests

```bash
PYTHONPATH=sdks/python python -m unittest discover -s sdks/python/tests
```
