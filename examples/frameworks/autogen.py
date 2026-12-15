"""AutoGen (AgentChat) FunctionTool backed by the OpenScrape Python SDK.

Install:
    pip install ./sdks/python autogen-agentchat autogen-ext
Run:
    python examples/frameworks/autogen.py https://example.com

Status: syntax-checked in CI (py_compile); AutoGen is not a repo dependency,
so the wiring is not executed in CI.
"""

import sys

try:
    from autogen_core.tools import FunctionTool
except ImportError:
    print("Install autogen-agentchat: pip install autogen-agentchat autogen-ext")
    raise SystemExit(0)

from openscrape import OpenScrape


async def scrape_url(url: str) -> str:
    """Scrape a webpage with OpenScrape and return clean Markdown."""
    client = OpenScrape("http://localhost:3000")
    result = client.scrape(url, formats=["markdown"])
    return result.get("markdown") or ""


tool = FunctionTool(scrape_url, name="scrape_url", description="Scrape a webpage to clean Markdown.")

if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "https://example.com"
    import asyncio

    print(asyncio.run(tool.run_json({"url": target}, {}))[:500])
