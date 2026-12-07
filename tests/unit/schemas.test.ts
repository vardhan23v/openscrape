import { describe, expect, it } from "vitest";
import {
  CrawlRequestSchema,
  MAX_BATCH_URLS,
  BatchScrapeRequestSchema,
  ScrapeRequestSchema,
  SearchRequestSchema,
  normalizeUrl,
  stableHash,
} from "@openscrape/shared";

describe("request schema defaults", () => {
  it("applies scrape defaults without requiring optional fields", () => {
    const parsed = ScrapeRequestSchema.parse({ url: "https://example.com/article" });
    expect(parsed.formats).toEqual(["markdown"]);
    expect(parsed.mode).toBe("clean");
    expect(parsed.render).toBe("auto");
    expect(parsed.onlyMainContent).toBe(true);
    expect(parsed.timeoutMs).toBe(30_000);
    expect(parsed.cache).toBe(true);
    expect(parsed.respectRobotsTxt).toBe(true);
  });

  it("rejects non-http and relative scrape URLs", () => {
    expect(() => ScrapeRequestSchema.parse({ url: "ftp://example.com" })).toThrow();
    expect(() => ScrapeRequestSchema.parse({ url: "/relative" })).toThrow();
  });

  it("applies crawl defaults and keeps limits bounded", () => {
    const parsed = CrawlRequestSchema.parse({ url: "https://example.com" });
    expect(parsed.limit).toBe(50);
    expect(parsed.maxDepth).toBe(2);
    expect(parsed.sameDomain).toBe(true);
    expect(parsed.sitemap).toBe(true);
    expect(() => CrawlRequestSchema.parse({ url: "https://example.com", limit: 0 })).toThrow();
    expect(() =>
      CrawlRequestSchema.parse({ url: "https://example.com", limit: 100_000 }),
    ).toThrow();
  });

  it("defaults search and accepts scrape options", () => {
    const parsed = SearchRequestSchema.parse({ query: "openscrape" });
    expect(parsed.limit).toBe(10);
    expect(parsed.safeSearch).toBe(false);
    expect(parsed.scrapeLimit).toBe(3);
    expect(parsed.scrapeOptions).toBeUndefined();

    const withScrape = SearchRequestSchema.parse({
      query: "openscrape",
      scrapeOptions: { formats: ["markdown"], onlyMainContent: true },
      scrapeLimit: 2,
    });
    expect(withScrape.scrapeOptions?.formats).toEqual(["markdown"]);
    expect(withScrape.scrapeLimit).toBe(2);
  });

  it("bounds batch scrape size", () => {
    const urls = Array.from({ length: MAX_BATCH_URLS }, (_, index) => `https://example.com/${index}`);
    const parsed = BatchScrapeRequestSchema.parse({ urls });
    expect(parsed.urls).toHaveLength(MAX_BATCH_URLS);
    expect(parsed.concurrency).toBe(3);
    expect(() =>
      BatchScrapeRequestSchema.parse({
        urls: [...urls, "https://example.com/overflow"],
      }),
    ).toThrow();
  });
});

describe("shared helpers", () => {
  it("normalizes tracking parameters and trailing slashes", () => {
    const normalized = normalizeUrl("https://example.com/path/?utm_source=x&keep=1#frag", undefined, {
      removeTracking: true,
      removeTrailingSlash: true,
    });
    expect(normalized).toBe("https://example.com/path?keep=1");
  });

  it("hashes objects deterministically regardless of key order", () => {
    expect(stableHash({ a: 1, b: [2, 3] })).toBe(stableHash({ b: [2, 3], a: 1 }));
    expect(stableHash({ a: 1 })).not.toBe(stableHash({ a: 2 }));
  });
});
