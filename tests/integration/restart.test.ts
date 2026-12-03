import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type ApiServer } from "@openscrape/api";
import { createLogger } from "@openscrape/config";
import { createStorage } from "@openscrape/storage";
import type { CrawlJob } from "@openscrape/shared";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";
import { testConfig } from "../helpers/config.js";

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function queuedJob(id: string, url: string): CrawlJob {
  const now = new Date().toISOString();
  return {
    id,
    status: "queued",
    startUrl: url,
    startUrls: [url],
    options: {
      url,
      limit: 2,
      maxDepth: 1,
      sameDomain: true,
      allowSubdomains: false,
      sitemap: false,
      respectRobotsTxt: true,
      concurrency: 2,
      delayMs: 0,
      render: "http",
      mode: "clean",
      formats: ["markdown"],
      includeLinks: true,
      timeoutMs: 10_000,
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

async function waitForTerminal(
  url: string,
  id: string,
): Promise<{ status: string; pages: unknown[]; error?: string }> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const response = await fetch(`${url}/v1/crawl/${id}`);
    const body = (await response.json()) as {
      data: { status: string; pages: unknown[]; error?: string };
    };
    if (["completed", "failed", "cancelled"].includes(body.data.status)) return body.data;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("crawl did not finish");
}

let fixture: FixtureServer;
let dir: string;
const servers: ApiServer[] = [];

beforeAll(async () => {
  fixture = await startFixtureServer();
  dir = mkdtempSync(join(tmpdir(), "openscrape-restart-"));
});

afterAll(async () => {
  for (const server of servers) await server.close().catch(() => undefined);
  await fixture?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("persistence and restart", () => {
  it("persists completed crawls across a process restart (SQLite)", async () => {
    const sqlitePath = join(dir, "restart.db");
    const makeServer = async (): Promise<{ server: ApiServer; url: string }> => {
      const port = await freePort();
      const config = testConfig(fixture.port, {
        storage: { type: "sqlite", sqlitePath },
        server: { ...testConfig(fixture.port).server, host: "127.0.0.1", port },
      });
      const server = await startServer({ config, logger: createLogger(config) });
      servers.push(server);
      return { server, url: `http://127.0.0.1:${port}` };
    };

    const first = await makeServer();
    const created = await fetch(`${first.url}/v1/crawl`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: fixture.baseUrl,
        limit: 2,
        maxDepth: 1,
        sitemap: false,
        concurrency: 2,
      }),
    });
    expect(created.status).toBe(202);
    const job = ((await created.json()) as { data: { id: string } }).data;
    const completed = await waitForTerminal(first.url, job.id);
    expect(completed.status).toBe("completed");
    expect(completed.pages.length).toBeGreaterThan(0);
    await first.server.close();

    // New process-equivalent server against the same SQLite file.
    const second = await makeServer();
    const response = await fetch(`${second.url}/v1/crawl/${job.id}`);
    expect(response.status).toBe(200);
    const persisted = ((await response.json()) as {
      data: { status: string; pages: unknown[] };
    }).data;
    expect(persisted.status).toBe("completed");
    expect(persisted.pages.length).toBe(completed.pages.length);
    await second.server.close();
  });

  it("requeues jobs that were still queued when the process stopped", async () => {
    const sqlitePath = join(dir, "queued.db");
    const storage = await createStorage({ type: "sqlite", sqlitePath });
    await storage.createCrawlJob(queuedJob("crawl_pending_restart", fixture.baseUrl));
    await storage.close();

    const port = await freePort();
    const config = testConfig(fixture.port, {
      storage: { type: "sqlite", sqlitePath },
      server: { ...testConfig(fixture.port).server, host: "127.0.0.1", port },
    });
    const server = await startServer({ config, logger: createLogger(config) });
    servers.push(server);
    const recovered = await waitForTerminal(`http://127.0.0.1:${port}`, "crawl_pending_restart");
    expect(recovered.status).toBe("completed");
    expect(recovered.pages.length).toBeGreaterThan(0);
    await server.close();
  });
});
