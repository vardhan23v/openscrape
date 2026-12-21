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

  it("propagates PDF page-selection metadata and extraction truncation", async () => {
    const pdf = makePdf("A".repeat(200));
    const selected = await extractPdfText(pdf, {
      maxPages: 10,
      maxChars: 50,
      pageRanges: "1",
    });
    expect(selected.selectedPages).toEqual([1]);
    expect(selected.truncated).toBe(true);
    expect(selected.metadata).toMatchObject({ selectedPages: [1], scannedLikely: false });

    const result = await scraper.scrape(
      request(`${fixture.baseUrl}/pdf`, {
        formats: ["markdown", "text", "json"],
        pdfPages: "1",
        maxChars: 10000,
      }),
    );
    expect(result.json?.selectedPages).toEqual([1]);
    expect(result.json?.scannedLikely).toBe(false);
    expect(result.metadata).toMatchObject({ selectedPages: [1], scannedLikely: false });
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

  it("decodes a charset declared only in the Content-Type header", async () => {
    const result = await scraper.scrape(
      request(`${fixture.baseUrl}/charset-header`, { formats: ["text", "markdown"] }),
    );
    expect(result.text).toContain("Café");
    expect(result.text).toContain("Résumé");
  });

  it("decodes a charset declared only in a meta tag", async () => {
    const result = await scraper.scrape(
      request(`${fixture.baseUrl}/charset-meta`, { formats: ["text", "markdown"] }),
    );
    expect(result.text).toContain("“Meta”");
  });

  it("strips a UTF-8 BOM before parsing", async () => {
    const result = await scraper.scrape(
      request(`${fixture.baseUrl}/bom`, { formats: ["text", "markdown"] }),
    );
    expect(result.title).toBe("BOM Fixture");
    expect(result.text?.startsWith("\uFEFF")).toBe(false);
  });

  it("drops caller credentials when a redirect changes origin", async () => {
    const result = await scraper.scrape(
      request(`${fixture.baseUrl}/redirect-cross-origin`, {
        formats: ["json"],
        includeLinks: false,
        headers: {
          authorization: "Bearer super-secret",
          cookie: "session=super-secret",
          "x-custom-header": "keep-me",
        },
      }),
    );
    expect(result.finalUrl).toContain("/echo-headers");
    const received = result.json as Record<string, string>;
    expect(received.authorization).toBeUndefined();
    expect(received.cookie).toBeUndefined();
    expect(received["x-custom-header"]).toBe("keep-me");
  });

  it("inflates a gzipped sitemap served without Content-Encoding", async () => {
    const document = await scraper.fetchDocument(`${fixture.baseUrl}/sitemap.xml.gz`);
    expect(document.statusCode).toBe(200);
    expect(document.body).toContain("gz-sitemap-page");
  });

  it("rejects non-http URLs during validation", async () => {
    expect(() => request("file:///etc/passwd")).toThrow();
  });
});
