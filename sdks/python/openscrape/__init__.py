"""OpenScrape Python SDK."""

from .client import OpenScrape, OpenScrapeError

# Mirrors the TypeScript SDK's `OpenScrapeClient` export name.
OpenScrapeClient = OpenScrape

__all__ = ["OpenScrape", "OpenScrapeClient", "OpenScrapeError"]
__version__ = "0.1.0"
