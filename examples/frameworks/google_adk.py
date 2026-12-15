"""Google ADK tool backed by the OpenScrape Python SDK.

Install:
    pip install ./sdks/python google-adk
Run:
    python examples/frameworks/google_adk.py https://example.com

Status: syntax-checked in CI (py_compile); google-adk is not a repo
dependency, so the wiring is not executed in CI.
"""

import sys

try:
    from google.adk.tools import FunctionTool
except ImportError:
    print("Install google-adk: pip install google-adk")
    raise SystemExit(0)

from openscrape import OpenScrape


def scrape_url(url: str) -> str:
    """Scrape a webpage with OpenScrape and return clean Markdown."""
    client = OpenScrape("http://localhost:3000")
    result = client.scrape(url, formats=["markdown"])
    return result.get("markdown") or ""


tool = FunctionTool(func=scrape_url)

if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "https://example.com"
    print(scrape_url(target)[:500])
