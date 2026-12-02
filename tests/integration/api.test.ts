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

describe("REST API", () => {
  it("serves public health and OpenAPI documents", async () => {
    const { app } = await start();
    const health = await app.inject({ method: "GET", url: "/v1/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ success: true, data: { status: "ok" } });

    const root = await app.inject({ method: "GET", url: "/health" });
    expect(root.statusCode).toBe(200);

    const openapi = await app.inject({ method: "GET", url: "/openapi.json" });
    expect(openapi.statusCode).toBe(200);
    const spec = openapi.json() as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/v1/scrape"]).toBeTruthy();
    expect(spec.paths["/v1/crawl/{id}"]).toBeTruthy();
  });

  it("scrapes with the documented success envelope", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/v1/scrape",
      payload: { url: fixture.baseUrl, formats: ["markdown"], includeLinks: true },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { success: boolean; data: { markdown: string; links: unknown[] } };
    expect(body.success).toBe(true);
    expect(body.data.markdown).toContain("OpenScrape");
    expect(response.headers["x-cache"]).toBeDefined();
  });

  it("returns structured validation errors", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/v1/scrape",
      payload: { url: "not a url" },
    });
    expect(response.statusCode).toBe(400);
    const body = response.json() as { success: boolean; error: { code: string } };
    expect(body.success).toBe(false);
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("blocks private addresses when private networking is disabled", async () => {
    const { app } = await start({
      request: {
        ...testConfig(fixture.port).request,
        allowPrivateNetwork: false,
        allowedPorts: [fixture.port],
      },
    });
    const response = await app.inject({
      method: "POST",
      url: "/v1/scrape",
      payload: { url: fixture.baseUrl },
    });
    expect(response.statusCode).toBe(400);
    expect((response.json() as { error: { code: string } }).error.code).toBe("BLOCKED_HOST");
  });

  it("requires a valid API key when auth is enabled", async () => {
    const { app } = await start({
      auth: { apiKeys: ["test-key-123"], required: true },
    });

    const denied = await app.inject({
      method: "POST",
      url: "/v1/map",
      payload: { url: fixture.baseUrl },
    });
    expect(denied.statusCode).toBe(401);
    expect((denied.json() as { error: { code: string } }).error.code).toBe("AUTH_REQUIRED");

    const allowed = await app.inject({
      method: "POST",
      url: "/v1/map",
      payload: { url: fixture.baseUrl, includeSitemaps: false },
      headers: { authorization: "Bearer test-key-123" },
    });
    expect(allowed.statusCode).toBe(200);

    const wrong = await app.inject({
      method: "POST",
      url: "/v1/search",
      payload: { query: "x", provider: "mock" },
      headers: { "x-api-key": "wrong" },
    });
    expect(wrong.statusCode).toBe(401);

    const health = await app.inject({ method: "GET", url: "/v1/health" });
    expect(health.statusCode).toBe(200);
  });

  it("rate limits non-public routes", async () => {
    const base = testConfig(fixture.port);
    const { app } = await start({
      rateLimit: { enabled: true, max: 2, windowMs: 60_000 },
      auth: { apiKeys: [], required: false },
      request: base.request,
    });
    const payload = { url: fixture.baseUrl, includeSitemaps: false };
    const first = await app.inject({ method: "POST", url: "/v1/map", payload });
    const second = await app.inject({ method: "POST", url: "/v1/map", payload });
    const third = await app.inject({ method: "POST", url: "/v1/map", payload });
    expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
    expect(third.statusCode).toBe(429);
    expect((third.json() as { error: { code: string } }).error.code).toBe("RATE_LIMITED");
  });

  it("runs a crawl job end to end and supports cancellation semantics", async () => {
    const { app } = await start();
    const created = await app.inject({
      method: "POST",
      url: "/v1/crawl",
      payload: {
        url: fixture.baseUrl,
        limit: 3,
        maxDepth: 1,
        sitemap: false,
        concurrency: 2,
      },
    });
    expect(created.statusCode).toBe(202);
    const job = (created.json() as { data: { id: string; status: string } }).data;
    expect(job.status).toBe("queued");
    expect(created.headers.location).toContain(job.id);

    let final: { status: string; pages: unknown[] } | undefined;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const status = await app.inject({ method: "GET", url: `/v1/crawl/${job.id}` });
      const body = status.json() as { data: { status: string; pages: unknown[] } };
      if (["completed", "failed", "cancelled"].includes(body.data.status)) {
        final = body.data;
        break;
      }
    }
    expect(final?.status).toBe("completed");
    expect(final?.pages.length).toBeGreaterThan(0);

    const cancel = await app.inject({
      method: "POST",
      url: `/v1/crawl/${job.id}/cancel`,
    });
    expect(cancel.statusCode).toBe(200);

    const missing = await app.inject({ method: "GET", url: "/v1/crawl/crawl_missing" });
    expect(missing.statusCode).toBe(404);
    expect((missing.json() as { error: { code: string } }).error.code).toBe("CRAWL_NOT_FOUND");
  });

  it("extracts, maps and searches through the API", async () => {
    const { app } = await start();

    const extract = await app.inject({
      method: "POST",
      url: "/v1/extract",
      payload: {
        url: `${fixture.baseUrl}/jsonld`,
        mode: "deterministic",
        schema: { type: "object", properties: { name: { type: "string" } } },
      },
    });
    expect(extract.statusCode).toBe(200);

    const map = await app.inject({
      method: "POST",
      url: "/v1/map",
      payload: { url: fixture.baseUrl, includeSitemaps: true },
    });
    expect(map.statusCode).toBe(200);

    const search = await app.inject({
      method: "POST",
      url: "/v1/search",
      payload: { query: "test", provider: "mock", limit: 1 },
    });
    expect(search.statusCode).toBe(200);
    expect((search.json() as { data: { results: unknown[] } }).data.results).toHaveLength(1);
  });

  it("returns a JSON 404 envelope for unknown routes", async () => {
    const { app } = await start();
    const response = await app.inject({ method: "GET", url: "/v1/does-not-exist" });
    expect(response.statusCode).toBe(404);
    expect((response.json() as { error: { code: string } }).error.code).toBe("NOT_FOUND");
  });
});
