import robotsParser from "robots-parser";
import { OpenScrapeError, type Logger } from "@openscrape/shared";
import type { SafeHttpClient } from "./http.js";

type RobotsParserInstance = ReturnType<typeof robotsParser>;

interface RobotsEntry {
  parser: RobotsParserInstance | null;
  expiresAt: number;
  disallowAll: boolean;
}

/**
 * Fetches and caches robots.txt per origin. Failures are fail-open (allowed)
 * except for explicit 401/403 responses, which are treated as disallow-all.
 */
export class RobotsManager {
  private readonly cache = new Map<string, RobotsEntry>();

  constructor(
    private readonly client: SafeHttpClient,
    private readonly options: {
      userAgent: string;
      timeoutMs: number;
      allowPrivateNetwork: boolean;
      logger?: Logger;
    },
  ) {}

  private async load(origin: string): Promise<RobotsEntry> {
    const cached = this.cache.get(origin);
    if (cached && cached.expiresAt > Date.now()) return cached;
    // Sweep expired entries periodically so the cache cannot grow without
    // bound in a long-lived process crawling many origins.
    if (this.cache.size > 1000) {
      const now = Date.now();
      for (const [key, entry] of this.cache) {
        if (entry.expiresAt <= now) this.cache.delete(key);
      }
    }

    const robotsUrl = new URL("/robots.txt", origin).toString();
    let entry: RobotsEntry;
    try {
      const response = await this.client.fetchPage(robotsUrl, {
        timeoutMs: Math.min(this.options.timeoutMs, 10_000),
        maxBytes: 512 * 1024,
        maxRedirects: 3,
        accept: "text/plain",
      });
      if (response.statusCode === 401 || response.statusCode === 403) {
        entry = { parser: null, disallowAll: true, expiresAt: Date.now() + 600_000 };
      } else if (response.statusCode >= 400) {
        entry = { parser: null, disallowAll: false, expiresAt: Date.now() + 600_000 };
      } else {
        entry = {
          parser: robotsParser(robotsUrl, response.body),
          disallowAll: false,
          expiresAt: Date.now() + 600_000,
        };
      }
    } catch (error) {
      this.options.logger?.debug("robots.txt fetch failed; allowing by default", {
        origin,
        error: error instanceof Error ? error.message : String(error),
      });
      entry = { parser: null, disallowAll: false, expiresAt: Date.now() + 300_000 };
    }
    this.cache.set(origin, entry);
    return entry;
  }

  async isAllowed(url: string): Promise<boolean> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new OpenScrapeError("INVALID_URL", `Invalid URL: ${url}`);
    }
    const entry = await this.load(parsed.origin);
    if (entry.disallowAll) return false;
    if (!entry.parser) return true;
    const allowed = entry.parser.isAllowed(url, this.options.userAgent);
    return allowed !== false;
  }

  async assertAllowed(url: string): Promise<void> {
    if (!(await this.isAllowed(url))) {
      throw new OpenScrapeError(
        "ROBOTS_DISALLOWED",
        `Blocked by robots.txt: ${url}`,
        { details: { url } },
      );
    }
  }

  clear(): void {
    this.cache.clear();
  }
}
