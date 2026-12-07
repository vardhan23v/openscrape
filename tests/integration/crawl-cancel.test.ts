import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEngine, type OpenScrapeEngine } from "@openscrape/core";
import { createLogger } from "@openscrape/config";
import type { CrawlJob } from "@openscrape/shared";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";
import { testConfig } from "../helpers/config.js";

let fixture: FixtureServer;
let engine: OpenScrapeEngine;

beforeAll(async () => {
  fixture = await startFixtureServer();
  const config = testConfig(fixture.port);
  engine = await createEngine({
    config,
    browser: null,
    logger: createLogger(config),
  });
});

afterAll(async () => {
  await engine?.close();
  await fixture?.close();
});

async function waitForTerminal(id: string, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  let last: CrawlJob | undefined;
  while (Date.now() < deadline) {
    last = await engine.getCrawlJob(id);
    if (["completed", "failed", "cancelled"].includes(last.status)) return last;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Crawl ${id} did not finish; last status ${last?.status}`);
}

describe("crawl cancellation", () => {
  it("persists a cancelled status and does not overwrite it with later saves", async () => {
    const job = await engine.crawl({
      url: fixture.baseUrl,
      limit: 25,
      maxDepth: 3,
      delayMs: 100,
      respectRobotsTxt: false,
      concurrency: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    const cancelled = await engine.cancelCrawl(job.id);
    expect(cancelled.cancelRequested).toBe(true);

    const terminal = await waitForTerminal(job.id);
    expect(terminal.status).toBe("cancelled");
    expect(terminal.cancelRequested).toBe(true);
    expect(terminal.completedAt).toBeTruthy();
  });

  it("cancels a queued job immediately", async () => {
    const config = testConfig(fixture.port);
    const manual = await createEngine({
      config,
      browser: null,
      logger: createLogger(config),
      jobRunner: {
        name: "local",
        enqueue: async () => undefined,
        close: async () => undefined,
      },
    });
    try {
      const job = await manual.crawl({
        url: fixture.baseUrl,
        limit: 2,
        maxDepth: 1,
        respectRobotsTxt: false,
      });
      const cancelled = await manual.cancelCrawl(job.id);
      expect(cancelled.status).toBe("cancelled");
      const stored = await manual.getCrawlJob(job.id);
      expect(stored.status).toBe("cancelled");
      expect(stored.cancelRequested).toBe(true);
    } finally {
      await manual.close();
    }
  });
});
