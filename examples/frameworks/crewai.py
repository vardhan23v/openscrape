"""CrewAI tool backed by the OpenScrape Python SDK.

Install:
    pip install ./sdks/python crewai
Run:
    python examples/frameworks/crewai.py https://example.com

Status: syntax-checked in CI (py_compile); CrewAI is not a repo dependency,
so the wiring is not executed in CI.
"""

import sys

try:
    from crewai.tools import tool
except ImportError:
    print("Install crewai: pip install crewai")
    raise SystemExit(0)

from openscrape import OpenScrape


@tool("scrape_url")
def scrape_url(url: str) -> str:
    """Scrape a webpage with OpenScrape and return clean Markdown."""
    client = OpenScrape("http://localhost:3000")
    result = client.scrape(url, formats=["markdown"])
    return result.get("markdown") or ""


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "https://example.com"
    print(scrape_url.run({"url": target})[:500])
