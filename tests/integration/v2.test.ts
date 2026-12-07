import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer, type ApiServer } from "@openscrape/api";
import { createLogger } from "@openscrape/config";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";
import { testConfig } from "../helpers/config.js";

let fixture: FixtureServer;
const servers: ApiServer[] = [];

async function start(overrides: Parameters<typeof testConfig>[1] = {}): Promise<ApiServer> {
  const config = testConfig(fixture.port, overrides);
  const server = await buildServer({ config, logger: createLogger(config) });
  servers.push(server);
  return server;
}

beforeAll(async () => {
  fixture = await startFixtureServer();
});

afterAll(async () => {
  for (const server of servers) await server.close().catch(() => undefined);
  await fixture?.close();
});

describe("Firecrawl-compatible /v2 adapter", () => {
  it("scrapes with Firecrawl-shaped request and response", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/v2/scrape",
      payload: {
        url: fixture.baseUrl,
        formats: ["markdown", "links"],
        onlyMainContent: true,
      },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      success: boolean;
      data: {
        markdown: string;
        links: Array<{ url: string }>;
        metadata: { sourceURL: string; title: string; statusCode: number };
      };
    };
    expect(body.success).toBe(true);
    expect(body.data.markdown).toContain("OpenScrape");
    expect(body.data.links.length).toBeGreaterThan(0);
    expect(body.data.metadata.sourceURL).toBe(fixture.baseUrl);
    expect(body.data.metadata.title).toContain("OpenScrape");
    expect(body.data.metadata.statusCode).toBe(200);
  });

  it("reports unsupported formats and options instead of silently dropping them", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/v2/scrape",
      payload: {
        url: fixture.baseUrl,
        formats: ["summary", "markdown"],
        proxy: "stealth",
      },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { data: { markdown: string; warning: string } };
    expect(body.data.markdown).toContain("OpenScrape");
    expect(body.data.warning).toContain('"summary"');
    expect(body.data.warning).toContain('"proxy"');
  });

  it("returns Firecrawl-shaped errors", async () => {
    const { app } = await start();
    const invalid = await app.inject({
      method: "POST",
      url: "/v2/scrape",
      payload: { url: "ftp://example.com" },
    });
    expect(invalid.statusCode).toBe(400);
    const body = invalid.json() as { success: boolean; error: string };
    expect(body.success).toBe(false);
    expect(typeof body.error).toBe("string");
    expect(body.error.length).toBeGreaterThan(0);
  });

  it("runs a crawl lifecycle: create, status, errors and delete", async () => {
    const { app } = await start();
    const created = await app.inject({
      method: "POST",
      url: "/v2/crawl",
      payload: {
        url: `${fixture.baseUrl}/private/secret`,
        limit: 2,
        maxDiscoveryDepth: 0,
        sitemap: "skip",
      },
    });
    expect(created.statusCode).toBe(200);
    const createBody = created.json() as { success: boolean; id: string; url: string };
    expect(createBody.success).toBe(true);
    expect(createBody.id).toMatch(/^crawl_/);
    expect(createBody.url).toContain(`/v2/crawl/${createBody.id}`);

    let state: { status: string; data: Array<{ metadata: { sourceURL: string } }> } | undefined;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const status = await app.inject({
        method: "GET",
        url: `/v2/crawl/${createBody.id}?page=1&pageSize=50`,
      });
      expect(status.statusCode).toBe(200);
      state = status.json() as typeof state;
      if (state?.status !== "scraping") break;
    }
    expect(state?.status).toBe("completed");
    expect(Array.isArray(state?.data)).toBe(true);

    const errors = await app.inject({ method: "GET", url: `/v2/crawl/${createBody.id}/errors` });
    expect(errors.statusCode).toBe(200);
    const errorBody = errors.json() as { success: boolean; errors: unknown[]; robotsBlocked: string[] };
    expect(errorBody.success).toBe(true);
    expect(errorBody.robotsBlocked).toContain(`${fixture.baseUrl}/private/secret`);

    const deleted = await app.inject({ method: "DELETE", url: `/v2/crawl/${createBody.id}` });
    expect(deleted.statusCode).toBe(200);
    expect((deleted.json() as { success: boolean }).success).toBe(true);
  });

  it("maps a site", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/v2/map",
      payload: { url: fixture.baseUrl, sitemap: "skip", limit: 10 },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { success: boolean; links: Array<{ url: string }> };
    expect(body.success).toBe(true);
    expect(body.links.map((link) => link.url)).toContain(`${fixture.baseUrl}/`);
  });

  it("searches and returns web results in the Firecrawl shape", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/v2/search",
      payload: { query: "openscrape", limit: 2, sources: ["web"], provider: "mock" },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      success: boolean;
      data: { web: Array<{ url: string; title: string; position: number }> };
    };
    expect(body.success).toBe(true);
    expect(body.data.web).toHaveLength(2);
    expect(body.data.web[0]?.position).toBe(1);
    expect(body.data.web[0]?.url).toContain("example.com");
  });

  it("accepts a webhook on a v2 crawl and signs deliveries", async () => {
    const { app } = await start({
      webhooks: { secret: "v2-webhook-secret-123", timeoutMs: 5000, maxRetries: 0 },
    });
    const before = fixture.webhookDeliveries.length;
    const created = await app.inject({
      method: "POST",
      url: "/v2/crawl",
      payload: {
        url: fixture.baseUrl,
        limit: 1,
        maxDiscoveryDepth: 0,
        sitemap: "skip",
        webhook: {
          url: `${fixture.baseUrl}/webhook`,
          events: ["started", "completed"],
        },
      },
    });
    expect(created.statusCode).toBe(200);
    const id = (created.json() as { id: string }).id;

    for (let attempt = 0; attempt < 100; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const status = await app.inject({ method: "GET", url: `/v2/crawl/${id}` });
      if ((status.json() as { status: string }).status !== "scraping") break;
    }

    for (let attempt = 0; attempt < 100 && fixture.webhookDeliveries.length - before < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(fixture.webhookDeliveries.slice(before).map((entry) => (JSON.parse(entry.body) as { type: string }).type)).toEqual([
      "crawl.started",
      "crawl.completed",
    ]);
    expect(fixture.webhookDeliveries[before]?.headers["x-firecrawl-signature"]).toMatch(
      /^sha256=[a-f0-9]{64}$/,
    );
  });

  it("fails explicitly for asynchronous v2 batch scrape", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/v2/batch/scrape",
      payload: { urls: [fixture.baseUrl] },
    });
    expect(response.statusCode).toBe(501);
    const body = response.json() as { success: boolean; error: string };
    expect(body.success).toBe(false);
    expect(body.error).toContain("/v1/batch/scrape");
  });

  it("requires authentication on /v2 when keys are configured", async () => {
    const { app } = await start({ auth: { apiKeys: ["secret-key"], required: true } });
    const denied = await app.inject({
      method: "POST",
      url: "/v2/scrape",
      payload: { url: fixture.baseUrl },
    });
    expect(denied.statusCode).toBe(401);

    const allowed = await app.inject({
      method: "POST",
      url: "/v2/scrape",
      payload: { url: fixture.baseUrl },
      headers: { authorization: "Bearer secret-key" },
    });
    expect(allowed.statusCode).toBe(200);
  });
});
