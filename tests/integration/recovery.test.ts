import { describe, expect, it } from "vitest";
import { createEngine } from "@openscrape/core";
import { MemoryStorage } from "@openscrape/storage";
import { createLogger } from "@openscrape/config";
import type { CrawlJob } from "@openscrape/shared";
import { testConfig } from "../helpers/config.js";

function job(id: string, status: CrawlJob["status"]): CrawlJob {
  const now = new Date().toISOString();
  return {
    id,
    status,
    startUrl: "https://example.com/",
    startUrls: ["https://example.com/"],
    options: {
      url: "https://example.com/",
      limit: 5,
      maxDepth: 1,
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
      timeoutMs: 1000,
      retries: 0,
      useCache: true,
    },
    createdAt: now,
    updatedAt: now,
    progress: { discovered: 1, completed: 0, failed: 0, skipped: 0, queued: 1, total: 1 },
    pages: [],
    errors: [],
    warnings: [],
    cancelRequested: false,
  };
}

describe("crawl recovery", () => {
  it("requeues queued jobs and fails interrupted running jobs", async () => {
    const storage = new MemoryStorage();
    await storage.createCrawlJob(job("crawl_queued", "queued"));
    await storage.createCrawlJob(job("crawl_running", "running"));
    const enqueued: string[] = [];
    const config = testConfig(1);
    const engine = await createEngine({
      config,
      storage,
      browser: null,
      logger: createLogger(config),
      jobRunner: {
        name: "local",
        enqueue: async (id) => {
          enqueued.push(id);
        },
        close: async () => undefined,
      },
    });

    const result = await engine.recoverCrawls();
    expect(result).toMatchObject({ requeued: 1, failed: 1, skipped: false });
    expect(enqueued).toEqual(["crawl_queued"]);
    expect((await storage.getCrawlJob("crawl_running"))?.status).toBe("failed");
    expect((await storage.getCrawlJob("crawl_running"))?.error).toContain("restart");
    await engine.close();
  });

  it("requeues Redis queued jobs and leaves fresh running jobs alone", async () => {
    const storage = new MemoryStorage();
    await storage.createCrawlJob(job("crawl_queued", "queued"));
    await storage.createCrawlJob(job("crawl_running", "running"));
    const enqueued: string[] = [];
    const config = testConfig(1);
    const engine = await createEngine({
      config,
      storage,
      browser: null,
      logger: createLogger(config),
      jobRunner: {
        name: "redis",
        enqueue: async (id) => {
          enqueued.push(id);
        },
        close: async () => undefined,
      },
    });
    const result = await engine.recoverCrawls();
    expect(result).toMatchObject({ requeued: 1, failed: 0, skipped: false });
    expect(enqueued).toEqual(["crawl_queued"]);
    expect((await storage.getCrawlJob("crawl_running"))?.status).toBe("running");
    await engine.close();
  });

  it("fails Redis running jobs that have been stale for too long", async () => {
    const storage = new MemoryStorage();
    const stale = job("crawl_stale", "running");
    stale.updatedAt = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    await storage.createCrawlJob(stale);
    const config = testConfig(1);
    const engine = await createEngine({
      config,
      storage,
      browser: null,
      logger: createLogger(config),
      jobRunner: {
        name: "redis",
        enqueue: async () => undefined,
        close: async () => undefined,
      },
    });
    expect(await engine.recoverCrawls()).toMatchObject({ failed: 1 });
    expect((await storage.getCrawlJob("crawl_stale"))?.status).toBe("failed");
    await engine.close();
  });
});
