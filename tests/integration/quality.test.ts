import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crawlSite } from "@openscrape/crawler";
import { createBrowserManager, type BrowserManager } from "@openscrape/browser";
import { createScraperService, type ScraperService } from "@openscrape/scraper";
import { CrawlRequestSchema, ScrapeRequestSchema } from "@openscrape/shared";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";

let fixture: FixtureServer;
let scraper: ScraperService;
let browser: BrowserManager;

function request(url: string, overrides: Record<string, unknown> = {}) {
  return ScrapeRequestSchema.parse({
    url,
    formats: ["markdown", "text", "html"],
    respectRobotsTxt: true,
    cache: false,
    ...overrides,
  }) as never;
}

beforeAll(async () => {
  fixture = await startFixtureServer();
  browser = createBrowserManager({
    headless: true,
    timeoutMs: 30_000,
    maxConcurrency: 1,
    blockAds: true,
    allowPrivateNetwork: true,
    allowedPorts: [fixture.port],
    allowedHosts: [],
  });
  scraper = createScraperService({
    userAgent: "OpenScrapeTest/1.0",
    timeoutMs: 15_000,
    maxBytes: 5 * 1024 * 1024,
    maxRedirects: 5,
    allowPrivateNetwork: true,
    allowedPorts: [fixture.port],
    allowedHosts: [],
    browser,
  });
});

afterAll(async () => {
  await scraper?.close();
  await browser?.close();
  await fixture?.close();
});

const scrapePage = async (url: string, options: { respectRobotsTxt: boolean }) =>
  scraper.scrape(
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
      timeoutMs: 15_000,
      mobile: false,
      screenshot: false,
      fullPageScreenshot: false,
      scrollToBottom: false,
      maxScrolls: 5,
      cache: false,
      respectRobotsTxt: options.respectRobotsTxt,
    },
    new AbortController().signal,
  );

describe("scraping quality", () => {
  it("extracts page-specific content from paginated pages", async () => {
    for (const page of [1, 2, 3]) {
      const result = await scraper.scrape(
        request(`${fixture.baseUrl}/pagination?page=${page}`),
      );
      expect(result.success).toBe(true);
      expect(result.markdown ?? "").toContain(`Pagination Page ${page}`);
      expect(result.markdown ?? "").toContain(`PAGE-${page}-MARKER`);
    }
  });

  it("preserves table rows in markdown", async () => {
    const result = await scraper.scrape(request(`${fixture.baseUrl}/table`));
    expect(result.success).toBe(true);
    expect(result.markdown).toContain("Plan");
    expect(result.markdown).toContain("Enterprise");
    expect(result.markdown).toContain("100,000");
    expect(result.markdown).toContain("Unlimited");
  });

  it("keeps main content on navigation-heavy pages", async () => {
    const result = await scraper.scrape(request(`${fixture.baseUrl}/nav-heavy`));
    expect(result.success).toBe(true);
    expect(result.markdown ?? "").toContain("NAV-MAIN-CONTENT");
    // Boilerplate navigation must not dominate the extracted article.
    expect((result.markdown ?? "").length).toBeLessThan(6000);
    expect(result.text ?? "").not.toContain("Navigation item 59");
  });

  it("extracts content from malformed HTML without crashing", async () => {
    const result = await scraper.scrape(request(`${fixture.baseUrl}/malformed`));
    expect(result.success).toBe(true);
    expect(result.title).toBe("Malformed Fixture");
    expect(result.markdown).toContain("Malformed Fixture");
    expect(result.markdown).toContain("Unclosed paragraph");
  });

  it("follows redirect chains and reports the final URL", async () => {
    const result = await scraper.scrape(request(`${fixture.baseUrl}/redirect-chain`));
    expect(result.success).toBe(true);
    expect(new URL(result.finalUrl).pathname).toBe("/about");
    expect(result.redirects?.length).toBe(3);
    expect(result.markdown).toContain("About OpenScrape");
  });

  it("handles empty responses without crashing", async () => {
    const result = await scraper.scrape(request(`${fixture.baseUrl}/empty`));
    expect(result.statusCode).toBe(200);
    expect(result.contentLength).toBe(0);
    expect(result.markdown ?? "").toBe("");
  });

  it("deduplicates equivalent links while crawling", async () => {
    const before = fixture.requests.length;
    const outcome = await crawlSite(
      CrawlRequestSchema.parse({
        url: `${fixture.baseUrl}/nested`,
        limit: 10,
        maxDepth: 3,
        concurrency: 2,
        sitemap: false,
        respectRobotsTxt: true,
        sameDomain: true,
        retries: 0,
      }),
      {
        scrapePage,
        fetchDocument: (url, options) => scraper.fetchDocument(url, options),
      },
    );
    expect(outcome.status).toBe("completed");
    const paths = fixture.requests.slice(before);
    const levelOne = paths.filter((path) => path === "/nested/level-1");
    expect(levelOne.length).toBe(1);
    const levelTwo = paths.filter((path) => path === "/nested/level-1/level-2");
    expect(levelTwo.length).toBe(1);
  });

  it("renders infinite scroll content in the browser", async () => {
    const rendered = await browser.render({
      url: `${fixture.baseUrl}/infinite-scroll`,
      scrollToBottom: true,
      maxScrolls: 6,
      waitForTimeout: 100,
    });
    expect(rendered.html).toContain("Initial item 1");
    expect(rendered.html).toContain("Loaded item 3");
  });
});
