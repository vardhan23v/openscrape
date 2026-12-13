import { describe, expect, it } from "vitest";
import { crawlSite } from "@openscrape/crawler";
import type { CrawlRequest, LinkInfo, ScrapeResult } from "@openscrape/shared";

/**
 * crawl_website limits (package level, in-memory): max_pages, max_depth and
 * path filters bound the crawl, and results live only in the returned
 * outcome — crawlSite itself persists nothing.
 */

const BASE = "https://example.com";
const GRAPH: Record<string, string[]> = {
  "/": ["/a", "/b"],
  "/a": ["/a1"],
  "/b": [],
  "/a1": [],
};

function scrapeResult(url: string, links: LinkInfo[]): ScrapeResult {
  return {
    success: true,
    url,
    finalUrl: url,
    statusCode: 200,
    contentType: "text/html",
    engine: "http",
    requestedRender: "auto",
    mode: "clean",
    title: `Page ${url}`,
    metadata: {},
    markdown: `# Page ${url}`,
    text: `Page ${url}`,
    links,
    headings: [],
    structuredData: [],
    truncated: false,
    contentLength: 100,
    tokenEstimate: 25,
    tookMs: 1,
    cached: false,
    warnings: [],
    untrusted: true,
  };
}

function baseRequest(overrides: Partial<CrawlRequest> = {}): CrawlRequest {
  return {
    url: `${BASE}/`,
    limit: 50,
    maxDepth: 5,
    sameDomain: true,
    allowSubdomains: false,
    sitemap: false,
    respectRobotsTxt: true,
    concurrency: 2,
    delayMs: 0,
    render: "auto",
    mode: "clean",
    formats: ["markdown"],
    includeLinks: true,
    timeoutMs: 5000,
    retries: 0,
    useCache: false,
    ...overrides,
  };
}

async function runCrawl(request: CrawlRequest) {
  const visited: string[] = [];
  const outcome = await crawlSite(request, {
    scrapePage: async (url) => {
      visited.push(url);
      const path = new URL(url).pathname;
      const links = (GRAPH[path] ?? []).map((href) => ({
        url: new URL(href, BASE).toString(),
        text: href,
        internal: true,
      }));
      return scrapeResult(url, links);
    },
    fetchDocument: async () => {
      throw new Error("no sitemap in this test");
    },
  });
  return { outcome, visited };
}

describe("crawlSite limits", () => {
  it("stops at max_pages", async () => {
    const { outcome, visited } = await runCrawl(baseRequest({ limit: 2 }));
    expect(visited.length).toBeLessThanOrEqual(2);
    expect(outcome.pages.length).toBeLessThanOrEqual(2);
    expect(outcome.pages.length).toBeGreaterThanOrEqual(1);
  });

  it("stops at max_depth 0 (seed only)", async () => {
    const { outcome } = await runCrawl(baseRequest({ maxDepth: 0 }));
    expect(outcome.pages.map((p) => p.url)).toEqual([`${BASE}/`]);
  });

  it("respects max_depth 1 (no grandchildren)", async () => {
    const { outcome } = await runCrawl(baseRequest({ maxDepth: 1 }));
    const paths = outcome.pages.map((p) => new URL(p.url).pathname).sort();
    expect(paths).toEqual(["/", "/a", "/b"]);
  });

  it("exclude_paths keeps matching pages out", async () => {
    const { outcome } = await runCrawl(baseRequest({ excludePaths: ["/b"] }));
    const paths = outcome.pages.map((p) => new URL(p.url).pathname);
    expect(paths).not.toContain("/b");
    expect(paths).toContain("/a1");
  });

  it("include_paths restricts the crawl to matching paths (seed always included)", async () => {
    const { outcome } = await runCrawl(baseRequest({ includePaths: ["/a"] }));
    const paths = outcome.pages.map((p) => new URL(p.url).pathname).sort();
    // Patterns match exactly: /a qualifies, /b and /a1 do not; seed always runs.
    expect(paths).toEqual(["/", "/a"]);
  });
});
