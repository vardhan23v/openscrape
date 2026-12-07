import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "@openscrape/config";
import { createEngine, WebhookDispatcher, type OpenScrapeEngine } from "@openscrape/core";
import type { CrawlJob } from "@openscrape/shared";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";
import { testConfig } from "../helpers/config.js";

let fixture: FixtureServer;
let engine: OpenScrapeEngine | undefined;

beforeEach(async () => {
  fixture = await startFixtureServer();
});

afterEach(async () => {
  await engine?.close().catch(() => undefined);
  engine = undefined;
  await fixture?.close();
});

async function startEngine(overrides: Parameters<typeof testConfig>[1] = {}): Promise<OpenScrapeEngine> {
  const config = testConfig(fixture.port, overrides);
  engine = await createEngine({ config, browser: null, logger: createLogger(config) });
  return engine;
}

async function waitForTerminal(target: OpenScrapeEngine, id: string) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const status = await target.getCrawlStatus(id, { pageSize: 100 });
    if (["completed", "failed", "cancelled"].includes(status.status)) return status;
  }
  throw new Error("crawl did not finish");
}

describe("crawl webhooks", () => {
  it("signs and delivers started, page and completed events", async () => {
    const secret = "test-webhook-secret-123";
    const target = await startEngine({
      webhooks: { secret, timeoutMs: 5000, maxRetries: 0 },
    });

    const job = await target.crawl({
      url: fixture.baseUrl,
      limit: 1,
      maxDepth: 0,
      sitemap: false,
      webhook: {
        url: `${fixture.baseUrl}/webhook`,
        events: ["crawl.started", "crawl.page", "crawl.completed"],
        metadata: { tenant: "test" },
      },
    });

    const status = await waitForTerminal(target, job.id);
    expect(status.status).toBe("completed");

    const deliveries = fixture.webhookDeliveries;
    const events = deliveries.map((delivery) => (JSON.parse(delivery.body) as { type: string }).type);
    expect(events).toEqual(["crawl.started", "crawl.page", "crawl.completed"]);

    for (const delivery of deliveries) {
      const expected = `sha256=${createHmac("sha256", secret).update(delivery.body).digest("hex")}`;
      expect(delivery.headers["x-firecrawl-signature"]).toBe(expected);
      expect(delivery.headers["x-openscrape-event"]).toBeDefined();
      const payload = JSON.parse(delivery.body) as {
        id: string;
        metadata: Record<string, unknown>;
        data: unknown;
      };
      expect(payload.id).toBe(job.id);
      expect(payload.metadata).toEqual({ tenant: "test" });
      expect(delivery.body).not.toContain(secret);
    }

    expect(status.webhookDeliveries).toHaveLength(3);
    expect(status.webhookDeliveries?.every((entry) => entry.status === "delivered")).toBe(true);
    expect(status.webhookDeliveries?.map((entry) => entry.event)).toEqual(events);
  });

  it("refuses a webhook without a signing secret", async () => {
    const target = await startEngine({
      webhooks: { secret: undefined, timeoutMs: 5000, maxRetries: 0 },
    });
    await expect(
      target.crawl({
        url: fixture.baseUrl,
        webhook: { url: `${fixture.baseUrl}/webhook` },
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(fixture.webhookDeliveries).toHaveLength(0);
  });

  it("blocks webhook targets that resolve to private or metadata addresses", async () => {
    const base = testConfig(fixture.port);
    const target = await startEngine({
      webhooks: { secret: "test-webhook-secret-123", timeoutMs: 1000, maxRetries: 0 },
      request: { ...base.request, allowPrivateNetwork: false, allowedPorts: [80, 443] },
    });
    const dispatcher = new WebhookDispatcher(target.config, target.scraper.http, target.logger);
    const delivery = await dispatcher.deliver(
      { id: "crawl_test", status: "running" } as CrawlJob,
      {
        url: "http://169.254.169.254/latest/meta-data/",
        events: ["crawl.started"],
        secret: "test-webhook-secret-123",
      },
      "crawl.started",
      {},
    );
    expect(delivery?.status).toBe("failed");
    expect(delivery?.error ?? "").toMatch(/blocked/i);
    expect(fixture.webhookDeliveries).toHaveLength(0);
  });
});
