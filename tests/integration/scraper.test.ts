import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createScraperService,
  extractPdfText,
  type ScraperService,
} from "@openscrape/scraper";
import { ScrapeRequestSchema } from "@openscrape/shared";
import { makePdf, startFixtureServer, type FixtureServer } from "../fixtures/server.js";

let fixture: FixtureServer;
let scraper: ScraperService;

function request(url: string, overrides: Record<string, unknown> = {}) {
  return ScrapeRequestSchema.parse({
    url,
    formats: ["markdown", "text", "html"],
    respectRobotsTxt: true,
    ...overrides,
  }) as never;
}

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

describe("HTTP scraping", () => {
  it("extracts markdown, text, metadata and links from HTML", async () => {
    const result = await scraper.scrape(request(fixture.baseUrl, { includeLinks: true }));
    expect(result.success).toBe(true);
    expect(result.engine).toBe("http");
    expect(result.statusCode).toBe(200);
    expect(result.title).toContain("OpenScrape Fixture Home");
    expect(result.markdown).toContain("HTTP-first scraping");
    expect(result.text).toContain("OpenScrape");
    expect(result.html).toContain("<p>");
    expect(result.links?.some((link) => link.url.endsWith("/about"))).toBe(true);
    expect(result.links?.some((link) => !link.internal)).toBe(true);
    expect(result.metadata?.title).toBeTruthy();
    expect(result.untrusted).toBe(true);
  });

  it("returns JSON content without HTML extraction", async () => {
    const result = await scraper.scrape(
      request(`${fixture.baseUrl}/json`, { formats: ["markdown", "json"] }),
    );
    expect(result.success).toBe(true);
    expect(result.markdown).toContain("hello");
    expect(result.json).toMatchObject({ hello: "world", count: 3 });
  });

  it("follows redirects and reports the final URL", async () => {
    const result = await scraper.scrape(request(`${fixture.baseUrl}/redirect`));
    expect(result.success).toBe(true);
    expect(result.finalUrl).toContain("/about");
    expect(result.title).toContain("About");
  });

  it("reports HTTP errors without throwing", async () => {
    const result = await scraper.scrape(request(`${fixture.baseUrl}/error`));
    expect(result.success).toBe(false);
    expect(result.statusCode).toBe(500);
    expect(result.warnings.join(" ")).toContain("HTTP 500");
  });

  it("honours robots.txt", async () => {
    await expect(
      scraper.scrape(request(`${fixture.baseUrl}/private/secret`)),
    ).rejects.toMatchObject({ code: "ROBOTS_DISALLOWED" });
  });

  it("truncates explicitly and reports original length", async () => {
    const result = await scraper.scrape(
      request(`${fixture.baseUrl}/about`, { formats: ["markdown"], maxChars: 200 }),
    );
    expect(result.truncated).toBe(true);
    expect(result.truncatedAt).toBe(200);
    expect(result.contentLength).toBeLessThan(400);
    expect(result.originalContentLength).toBeGreaterThan(200);
    expect(result.warnings.join(" ")).toContain("truncated");
  });

  it("chunks content when requested", async () => {
    const result = await scraper.scrape(
      request(fixture.baseUrl, {
        formats: ["markdown"],
        chunk: { maxChars: 500, overlap: 50 },
      }),
    );
    expect(result.chunks?.length).toBeGreaterThan(1);
    expect(result.chunks?.every((chunk) => chunk.content.length <= 500)).toBe(true);
  });

  it("extracts text from PDF documents", async () => {
    const result = await scraper.scrape(
      request(`${fixture.baseUrl}/pdf`, { formats: ["markdown", "text", "json"] }),
    );
    expect(result.success).toBe(true);
    expect(result.engine).toBe("http");
    expect(result.contentType).toContain("application/pdf");
    expect(result.markdown).toContain("OpenScrape PDF fixture");
    expect(result.json?.pages).toBe(1);
    expect(result.metadata.pages).toBe(1);
  });

  it("enforces PDF page and character limits", async () => {
    const pdf = makePdf("A".repeat(200));
    await expect(
      extractPdfText(pdf, { maxPages: 0, maxChars: 1000 }),
    ).rejects.toMatchObject({ code: "TOO_LARGE" });
    const limited = await extractPdfText(pdf, { maxPages: 10, maxChars: 50 });
    expect(limited.text.length).toBeLessThanOrEqual(50);
    expect(limited.warnings.join(" ")).toContain("truncated");
  });

  it("rejects non-http URLs during validation", async () => {
    expect(() => request("file:///etc/passwd")).toThrow();
  });
});
