import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crawlSite, mapSite } from "@openscrape/crawler";
import { createScraperService, type ScraperService } from "@openscrape/scraper";
import { CrawlRequestSchema, MapRequestSchema } from "@openscrape/shared";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";

let fixture: FixtureServer;
let scraper: ScraperService;

beforeAll(async () => {
  fixture = await startFixtureServer();
  scraper = createScraperService({
    userAgent: "OpenScrapeTest/1.0",
    timeoutMs: 10_000,
    maxBytes: 5 * 1024 * 1024,
    maxRedirects: 5,
    allowPrivateNetwork: true,
    allowedPorts: [fixture.port],
    allowedHosts: [],
  });
});

afterAll(async () => {
  await scraper.close();
  await fixture.close();
});

const scrapePage = async (url: string, request: { respectRobotsTxt: boolean }) => {
  return scraper.scrape(
    {
      url,
      formats: ["markdown", "text"],
      mode: "clean",
      render: "http",
      onlyMainContent: true,
      includeLinks: true,
      includeImages: false,
      includeMetadata: true,
      includeStructuredData: false,
      timeoutMs: 10_000,
      mobile: false,
      screenshot: false,
      fullPageScreenshot: false,
      scrollToBottom: false,
      maxScrolls: 5,
      cache: false,
      respectRobotsTxt: request.respectRobotsTxt,
    },
    new AbortController().signal,
  );
};

describe("crawler", () => {
  it("crawls within depth and page limits and stays on the domain", async () => {
    const request = CrawlRequestSchema.parse({
      url: fixture.baseUrl,
      limit: 4,
      maxDepth: 1,
      concurrency: 2,
      sitemap: false,
      respectRobotsTxt: true,
      sameDomain: true,
      retries: 0,
    });
    const outcome = await crawlSite(request, {
      scrapePage,
      fetchDocument: (url, options) => scraper.fetchDocument(url, options),
    });

    expect(outcome.status).toBe("completed");
    expect(outcome.pages.length).toBeGreaterThan(0);
    expect(outcome.pages.length).toBeLessThanOrEqual(4);
    for (const page of outcome.pages) {
      expect(page.url.startsWith(fixture.baseUrl)).toBe(true);
      expect(page.depth).toBeLessThanOrEqual(1);
    }
    const home = outcome.pages.find((page) => new URL(page.url).pathname === "/");
    expect(home?.markdown).toContain("OpenScrape");
  });

  it("uses sitemaps for discovery", async () => {
    const request = CrawlRequestSchema.parse({
      url: fixture.baseUrl,
      limit: 10,
      maxDepth: 1,
      sitemap: true,
      respectRobotsTxt: true,
    });
    const outcome = await crawlSite(request, {
      scrapePage,
      fetchDocument: (url, options) => scraper.fetchDocument(url, options),
    });
    expect(outcome.sitemaps.length).toBeGreaterThan(0);
    expect(outcome.pages.some((page) => page.url.includes("sitemap-only-page"))).toBe(true);
    expect(outcome.pages.some((page) => page.url.includes("external.example"))).toBe(false);
  });

  it("skips robots-disallowed pages", async () => {
    const request = CrawlRequestSchema.parse({
      url: fixture.baseUrl,
      limit: 30,
      maxDepth: 2,
      sitemap: false,
      respectRobotsTxt: true,
    });
    const outcome = await crawlSite(request, {
      scrapePage,
      fetchDocument: (url, options) => scraper.fetchDocument(url, options),
    });
    const privatePage = outcome.pages.find((page) => page.url.includes("/private/secret"));
    if (privatePage) {
      expect(privatePage.status).toBe("skipped");
    }
    expect(outcome.pages.some((page) => page.status === "completed")).toBe(true);
  });

  it("can be cancelled", async () => {
    const controller = new AbortController();
    const request = CrawlRequestSchema.parse({
      url: fixture.baseUrl,
      limit: 20,
      maxDepth: 3,
      delayMs: 50,
      respectRobotsTxt: false,
    });
    setTimeout(() => controller.abort(), 20);
    const outcome = await crawlSite(request, {
      scrapePage,
      fetchDocument: (url, options) => scraper.fetchDocument(url, options),
      signal: controller.signal,
    });
    expect(outcome.status).toBe("cancelled");
  });
});

describe("site map", () => {
  it("discovers sitemap and internal links and filters by search", async () => {
    const request = MapRequestSchema.parse({
      url: fixture.baseUrl,
      limit: 50,
      maxDepth: 1,
      includeSitemaps: true,
      includeLinks: true,
    });
    const result = await mapSite(request, {
      fetchLinks: async (url, signal) => {
        const page = await scraper.scrape(
          {
            url,
            formats: ["text"],
            mode: "clean",
            render: "http",
            onlyMainContent: true,
            includeLinks: true,
            includeImages: false,
            includeMetadata: true,
            includeStructuredData: false,
            timeoutMs: 10_000,
            mobile: false,
            screenshot: false,
            fullPageScreenshot: false,
            scrollToBottom: false,
            maxScrolls: 5,
            cache: false,
            respectRobotsTxt: false,
          },
          signal,
        );
        return {
          finalUrl: page.finalUrl,
          title: page.title,
          statusCode: page.statusCode,
          links: page.links ?? [],
        };
      },
      fetchDocument: (url, options) => scraper.fetchDocument(url, options),
    });

    expect(result.success).toBe(true);
    expect(result.total).toBeGreaterThan(2);
    expect(result.urls.some((entry) => entry.source === "sitemap")).toBe(true);
    expect(result.urls.every((entry) => entry.url.startsWith(fixture.baseUrl))).toBe(true);
    expect(result.sitemaps.length).toBeGreaterThan(0);
  });

  it("filters discovered URLs with search", async () => {
    const request = MapRequestSchema.parse({
      url: fixture.baseUrl,
      limit: 50,
      search: "blog",
      includeSitemaps: true,
      includeLinks: true,
    });
    const result = await mapSite(request, {
      fetchLinks: async (url, signal) => {
        const page = await scraper.scrape(
          {
            url,
            formats: ["text"],
            mode: "clean",
            render: "http",
            onlyMainContent: true,
            includeLinks: true,
            includeImages: false,
            includeMetadata: true,
            includeStructuredData: false,
            timeoutMs: 10_000,
            mobile: false,
            screenshot: false,
            fullPageScreenshot: false,
            scrollToBottom: false,
            maxScrolls: 5,
            cache: false,
            respectRobotsTxt: false,
          },
          signal,
        );
        return { finalUrl: page.finalUrl, title: page.title, links: page.links ?? [] };
      },
      fetchDocument: (url, options) => scraper.fetchDocument(url, options),
    });
    expect(result.urls.length).toBeGreaterThan(0);
    expect(result.urls.every((entry) => entry.url.includes("blog") || entry.category.includes("blog"))).toBe(true);
  });
});
