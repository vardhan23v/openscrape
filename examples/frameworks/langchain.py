"""LangChain tool backed by the OpenScrape Python SDK.

Install:
    pip install ./sdks/python langchain-core
Run:
    python examples/frameworks/langchain.py https://example.com

Status: syntax-checked in CI (py_compile); the LangChain wiring itself is
not exercised in CI because langchain-core is not a repo dependency.
"""

import sys

try:
    from langchain_core.tools import StructuredTool
except ImportError:
    print("Install langchain-core: pip install langchain-core")
    raise SystemExit(0)

from openscrape import OpenScrape


def scrape_url(url: str, format: str = "markdown") -> str:
    """Scrape one URL with OpenScrape and return its content."""
    client = OpenScrape("http://localhost:3000")
    result = client.scrape(url, formats=[format], includeLinks=True)
    return result.get("markdown") or result.get("text") or result.get("html") or ""


tool = StructuredTool.from_function(
    func=scrape_url,
    name="scrape_url",
    description="Scrape a webpage with OpenScrape and return clean Markdown.",
)

if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "https://example.com"
    print(tool.invoke({"url": target})[:500])
