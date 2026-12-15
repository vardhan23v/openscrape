"""LlamaIndex FunctionTool backed by the OpenScrape Python SDK.

Install:
    pip install ./sdks/python llama-index-core
Run:
    python examples/frameworks/llama_index.py https://example.com

Status: syntax-checked in CI (py_compile); llama-index-core is not a repo
dependency, so the wiring is not executed in CI.
"""

import sys

try:
    from llama_index.core.tools import FunctionTool
except ImportError:
    print("Install llama-index-core: pip install llama-index-core")
    raise SystemExit(0)

from openscrape import OpenScrape


def scrape_url(url: str) -> str:
    """Scrape a webpage with OpenScrape and return clean Markdown."""
    client = OpenScrape("http://localhost:3000")
    result = client.scrape(url, formats=["markdown"])
    return result.get("markdown") or ""


tool = FunctionTool.from_defaults(fn=scrape_url, name="scrape_url")

if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "https://example.com"
    print(tool.call("scrape_url", url=target).content[:500])
