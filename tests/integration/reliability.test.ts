import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBrowserManager, type BrowserManager } from "@openscrape/browser";
import { createScraperService, type ScraperService } from "@openscrape/scraper";
import { ScrapeRequestSchema } from "@openscrape/shared";
import { loadConfig } from "@openscrape/config";
import { createEngine, type OpenScrapeEngine } from "@openscrape/core";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";

// Deterministic reliability regressions measured locally (2026-12-15):
// queued browser renders ignored abort signals (rejected after 3308ms for
// a 400ms abort) and timeout budgets (3702ms for an 800ms timeout), and an
// aborted auto-render was masked by HTTP fallback success. These tests
// pin the fixed behavior against local fixtures only.

let fixture: FixtureServer;
let browser: BrowserManager;
let scraper: ScraperService;
let engine: OpenScrapeEngine;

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
    timeoutMs: 30_000,
    maxRedirects: 5,
    allowPrivateNetwork: true,
    allowedPorts: [fixture.port],
    allowedHosts: [],
    browser,
  });
  const config = loadConfig({
    OPENSCRAPE_SKIP_DOTENV: "true",
    OPENSCRAPE_ENV: "test",
    OPENSCRAPE_LOG_LEVEL: "silent",
    OPENSCRAPE_STORAGE: "memory",
    OPENSCRAPE_RATE_LIMIT_ENABLED: "false",
    OPENSCRAPE_ALLOW_PRIVATE_NETWORK: "true",
    OPENSCRAPE_ALLOWED_PORTS: String(fixture.port),
    OPENSCRAPE_ALLOWED_HOSTS: "127.0.0.1",
    OPENSCRAPE_BROWSER_ENABLED: "false",
  });
  engine = await createEngine({ config });
}, 60_000);

afterAll(async () => {
  await scraper?.close().catch(() => undefined);
  await browser?.close().catch(() => undefined);
  await engine?.close().catch(() => undefined);
  await fixture?.close();
});

describe("browser queue cancellation and timeouts", () => {
  it("rejects a queued render promptly when aborted, with CANCELLED", async () => {
    const first = browser.render({ url: `${fixture.baseUrl}/slow-render`, timeoutMs: 15_000 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const controller = new AbortController();
    const started = Date.now();
    const queued = browser.render({
      url: `${fixture.baseUrl}/spa`,
      timeoutMs: 15_000,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 250);
    await expect(queued).rejects.toMatchObject({ code: "CANCELLED" });
    expect(Date.now() - started).toBeLessThan(1500);
    const rendered = await first;
    expect(rendered.html).toContain("Slow Render");
  }, 60_000);

  it("bounds queue wait by timeoutMs instead of waiting for a free slot", async () => {
    const first = browser.render({ url: `${fixture.baseUrl}/slow-render`, timeoutMs: 15_000 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const started = Date.now();
    await expect(
      browser.render({ url: `${fixture.baseUrl}/spa`, timeoutMs: 700 }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(Date.now() - started).toBeLessThan(1800);
    await first;
  }, 60_000);
});

describe("scraper cancellation", () => {
  const shellRequest = () =>
    ScrapeRequestSchema.parse({
      url: `${fixture.baseUrl}/shell-slow-nav`,
      formats: ["markdown"],
      render: "auto",
      headers: { "x-http-scrape": "1" },
      cache: false,
      respectRobotsTxt: false,
      timeoutMs: 15_000,
    });

  it("renders the slow-navigation shell when not cancelled (fixture control)", async () => {
    const result = await scraper.scrape(shellRequest());
    expect(result.engine).toBe("browser");
    expect(result.markdown ?? "").toContain("Rendered Shell");
  }, 60_000);

  it("propagates cancellation instead of masking it with HTTP fallback", async () => {
    const controller = new AbortController();
    const pending = scraper.scrape(shellRequest(), controller.signal);
    setTimeout(() => controller.abort(), 300);
    await expect(pending).rejects.toMatchObject({ code: "CANCELLED" });
  }, 60_000);
});

describe("browser size cap and recovery", () => {
  it("rejects rendered HTML over maxHtmlChars, then still renders", async () => {
    await expect(
      browser.render({ url: `${fixture.baseUrl}/huge-dom`, timeoutMs: 15_000, maxHtmlChars: 100_000 }),
    ).rejects.toMatchObject({ code: "TOO_LARGE" });
    const rendered = await browser.render({ url: `${fixture.baseUrl}/spa`, timeoutMs: 15_000 });
    expect(rendered.html).toContain("Rendered SPA");
  }, 60_000);

  it("renders repeatedly through one manager (cleanup loop)", async () => {
    for (let i = 0; i < 3; i += 1) {
      const rendered = await browser.render({ url: `${fixture.baseUrl}/spa`, timeoutMs: 15_000 });
      expect(rendered.html).toContain("Rendered SPA");
    }
    expect(browser.available).toBe(true);
  }, 60_000);
});

describe("batch partial failures", () => {
  it("reports per-item failures without aborting the batch", async () => {
    const batch = await engine.batchScrape({
      urls: [`${fixture.baseUrl}/about`, "http://127.0.0.1:9/down"],
      concurrency: 2,
      formats: ["markdown"],
      cache: false,
    });
    expect(batch.results).toHaveLength(2);
    expect(batch.results.filter((item) => item.success)).toHaveLength(1);
    const failed = batch.results.find((item) => !item.success);
    expect(failed?.error?.code).toBe("BLOCKED_PORT");
  }, 60_000);
});

describe("manager shutdown", () => {
  it("close() is idempotent and later renders fail as BROWSER_UNAVAILABLE", async () => {
    const manager = createBrowserManager({
      headless: true,
      timeoutMs: 30_000,
      maxConcurrency: 1,
      blockAds: true,
      allowPrivateNetwork: true,
      allowedPorts: [fixture.port],
      allowedHosts: [],
    });
    await manager.close();
    await manager.close();
    await expect(
      manager.render({ url: `${fixture.baseUrl}/spa`, timeoutMs: 5000 }),
    ).rejects.toMatchObject({ code: "BROWSER_UNAVAILABLE" });
  }, 60_000);
});
