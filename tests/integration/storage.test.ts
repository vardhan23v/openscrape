import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createStorage, type StorageAdapter } from "@openscrape/storage";
import type { CrawlJob } from "@openscrape/shared";

const dirs: string[] = [];

function tempDb(): string {
  const dir = mkdtempSync(join(tmpdir(), "openscrape-storage-"));
  dirs.push(dir);
  return join(dir, "test.db");
}

function job(id: string, status: CrawlJob["status"] = "queued"): CrawlJob {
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
      timeoutMs: 10000,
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

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("storage adapters", () => {
  it("persists crawl jobs across SQLite reconnects", async () => {
    const path = tempDb();
    let storage: StorageAdapter = await createStorage({ type: "sqlite", sqlitePath: path });
    await storage.createCrawlJob(job("crawl_persist"));
    await storage.close();

    storage = await createStorage({ type: "sqlite", sqlitePath: path });
    const loaded = await storage.getCrawlJob("crawl_persist");
    expect(loaded?.id).toBe("crawl_persist");
    expect(loaded?.startUrl).toBe("https://example.com/");
    expect((await storage.listCrawlJobs(10)).length).toBe(1);
    await storage.close();
  });

  it("bounds the SQLite response cache and expires entries", async () => {
    const storage = await createStorage({
      type: "sqlite",
      sqlitePath: tempDb(),
      cacheMaxEntries: 2,
    });
    await storage.cacheSet("a", "1", 60);
    await storage.cacheSet("b", "2", 60);
    await storage.cacheSet("c", "3", 60);
    expect(await storage.cacheGet("a")).toBeNull();
    expect(await storage.cacheGet("c")).toBe("3");

    await storage.cacheSet("expired", "x", 1);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(await storage.cacheGet("expired")).toBeNull();
    await storage.close();
  });

  it("bounds the memory cache and keeps recently used entries", async () => {
    const storage = await createStorage({ type: "memory", cacheMaxEntries: 2 });
    await storage.cacheSet("a", "1", 60);
    await storage.cacheSet("b", "2", 60);
    expect(await storage.cacheGet("a")).toBe("1"); // refresh a
    await storage.cacheSet("c", "3", 60);
    expect(await storage.cacheGet("a")).toBe("1");
    expect(await storage.cacheGet("b")).toBeNull();
    await storage.close();
  });

  it("claims a queued job atomically and preserves cancellation", async () => {
    const storage = await createStorage({ type: "memory", maxCrawlJobs: 10 });
    await storage.createCrawlJob(job("crawl_claim"));
    const [first, second] = await Promise.all([
      storage.claimCrawlJob("crawl_claim"),
      storage.claimCrawlJob("crawl_claim"),
    ]);
    const claimed = [first, second].filter((entry) => entry !== null);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]?.status).toBe("running");

    const running = (await storage.getCrawlJob("crawl_claim"))!;
    running.cancelRequested = true;
    await storage.updateCrawlJob(running);

    // A stale writer without the cancellation flag must not clear it.
    const stale = { ...running, cancelRequested: false, updatedAt: new Date(0).toISOString() };
    await storage.updateCrawlJob(stale);
    expect((await storage.getCrawlJob("crawl_claim"))?.cancelRequested).toBe(true);
    await storage.close();
  });

  it("prunes the oldest terminal crawl jobs beyond the bound", async () => {
    const storage = await createStorage({ type: "memory", maxCrawlJobs: 2 });
    await storage.createCrawlJob(job("old", "completed"));
    await storage.createCrawlJob(job("older", "failed"));
    await storage.createCrawlJob(job("fresh", "queued"));
    const ids = (await storage.listCrawlJobs(10)).map((entry) => entry.id);
    expect(ids).toContain("fresh");
    expect(ids.length).toBeLessThanOrEqual(2);
    await storage.close();
  });

  it.skipIf(!process.env.OPENSCRAPE_TEST_POSTGRES_URL)(
    "stores crawl jobs and cache values in PostgreSQL",
    async () => {
      const storage = await createStorage({
        type: "postgres",
        databaseUrl: process.env.OPENSCRAPE_TEST_POSTGRES_URL!,
        cacheMaxEntries: 10,
      });
      const id = `crawl_pg_${Date.now()}`;
      await storage.createCrawlJob(job(id));
      expect((await storage.getCrawlJob(id))?.id).toBe(id);
      await storage.cacheSet(id, "value", 60);
      expect(await storage.cacheGet(id)).toBe("value");
      await storage.deleteCrawlJob(id);
      await storage.close();
    },
  );
});
