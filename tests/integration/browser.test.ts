import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBrowserManager, type BrowserManager } from "@openscrape/browser";
import { createScraperService, type ScraperService } from "@openscrape/scraper";
import { ScrapeRequestSchema } from "@openscrape/shared";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";

let fixture: FixtureServer;
let secondFixture: FixtureServer;
let browser: BrowserManager;
let scraper: ScraperService;

beforeAll(async () => {
  fixture = await startFixtureServer();
  secondFixture = await startFixtureServer();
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
    timeoutMs: 30_000,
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
  await secondFixture?.close();
});

describe("browser rendering", () => {
  it("renders JavaScript-driven content", async () => {
    const rendered = await browser.render({
      url: `${fixture.baseUrl}/spa`,
      waitForTimeout: 800,
    });
    expect(rendered.html).toContain("Rendered SPA");
    expect(rendered.finalUrl).toContain("/spa");
    expect(rendered.statusCode).toBe(200);
  });

  it("executes click and type actions", async () => {
    const rendered = await browser.render({
      url: `${fixture.baseUrl}/interactive`,
      actions: [
        { type: "type", selector: "#name", text: "OpenScrape" },
        { type: "click", selector: "#go" },
        { type: "wait", ms: 100 },
      ],
    });
    expect(rendered.html).toContain("Hello OpenScrape");
    expect(rendered.actionLog.length).toBeGreaterThanOrEqual(3);
  });

  it("captures a PNG screenshot", async () => {
    const rendered = await browser.render({
      url: `${fixture.baseUrl}/about`,
      screenshot: true,
      viewport: { width: 800, height: 600 },
    });
    expect(rendered.screenshot?.mimeType).toBe("image/png");
    expect(rendered.screenshot?.base64.length).toBeGreaterThan(1000);
    expect(rendered.screenshot?.base64.startsWith("iVBORw0KGgo")).toBe(true);
    expect(rendered.screenshot?.width).toBe(800);
  });

  it("blocks subresource requests to disallowed ports", async () => {
    const rendered = await browser.render({
      url: `${fixture.baseUrl}/resource?target=${encodeURIComponent(secondFixture.baseUrl)}`,
      waitForTimeout: 500,
    });
    expect(rendered.html).toContain("Resource Fixture");
    expect(rendered.html).toContain("blocked");
    expect(secondFixture.requests.some((path) => path === "/image.png")).toBe(false);
    expect(secondFixture.requests.some((path) => path === "/fetch")).toBe(false);
  });

  it("blocks subresources whose hostname is not allowlisted", async () => {
    const restricted = createBrowserManager({
      headless: true,
      timeoutMs: 30_000,
      maxConcurrency: 1,
      blockAds: true,
      allowPrivateNetwork: false,
      allowedPorts: [fixture.port, secondFixture.port],
      allowedHosts: ["127.0.0.1"],
    });
    try {
      const target = `http://localhost:${secondFixture.port}`;
      const rendered = await restricted.render({
        url: `${fixture.baseUrl}/resource?target=${encodeURIComponent(target)}`,
        waitForTimeout: 800,
      });
      expect(rendered.html).toContain("Resource Fixture");
      expect(rendered.html).toContain("blocked");
      expect(secondFixture.requests.some((path) => path === "/image.png")).toBe(false);
      expect(secondFixture.requests.some((path) => path === "/fetch")).toBe(false);
    } finally {
      await restricted.close();
    }
  });

  it("scrapes a JavaScript page through automatic browser fallback", async () => {
    const result = await scraper.scrape(
      ScrapeRequestSchema.parse({
        url: `${fixture.baseUrl}/spa`,
        formats: ["markdown", "text"],
        render: "auto",
        timeoutMs: 30_000,
        respectRobotsTxt: true,
        waitForTimeout: 500,
      }) as never,
    );
    expect(result.engine).toBe("browser");
    expect(result.markdown).toContain("Rendered SPA");
  });
});
