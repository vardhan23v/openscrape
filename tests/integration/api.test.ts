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

  it("exposes version, readiness and capability metadata", async () => {
    const { app } = await start();

    const version = await app.inject({ method: "GET", url: "/v1/version" });
    expect(version.statusCode).toBe(200);
    const versionBody = version.json() as {
      data: { name: string; version: string; apiVersion: string; node: string };
    };
    expect(versionBody.data.name).toBe("OpenScrape");
    expect(versionBody.data.apiVersion).toBe("v1");
    expect(versionBody.data.node).toMatch(/^v\d+/);

    const capabilities = await app.inject({ method: "GET", url: "/v1/capabilities" });
    expect(capabilities.statusCode).toBe(200);
    const capabilityBody = capabilities.json() as {
      data: {
        features: Record<string, boolean>;
        providers: Array<{ kind: string; available: boolean }>;
        formats: string[];
        limits: { maxBatchUrls: number };
      };
    };
    expect(capabilityBody.data.features.batchScrape).toBe(true);
    expect(capabilityBody.data.features.searchScrapeOptions).toBe(true);
    expect(capabilityBody.data.features.webhooks).toBe(false);
    expect(capabilityBody.data.formats).toContain("markdown");
    expect(capabilityBody.data.limits.maxBatchUrls).toBe(50);
    const kinds = new Set(capabilityBody.data.providers.map((provider) => provider.kind));
    expect(kinds).toEqual(
      new Set(["storage", "queue", "browser", "search", "llm"]),
    );

    const readiness = await app.inject({ method: "GET", url: "/v1/ready" });
    expect(readiness.statusCode).toBe(200);
    const readyBody = readiness.json() as {
      data: { status: string; checks: Array<{ name: string; ok: boolean }> };
    };
    expect(readyBody.data.status).toBe("ready");
    expect(readyBody.data.checks.find((check) => check.name === "storage")?.ok).toBe(true);
  });

  it("batch scrapes with independent success and failure results", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/v1/batch/scrape",
      payload: {
        urls: [fixture.baseUrl, `${fixture.baseUrl}/about`, "http://127.0.0.1:1/"],
        formats: ["markdown"],
        concurrency: 2,
      },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      data: {
        success: boolean;
        total: number;
        completed: number;
        failed: number;
        results: Array<{ url: string; success: boolean; result?: { markdown?: string }; error?: { code: string } }>;
      };
    };
    expect(body.data.total).toBe(3);
    expect(body.data.completed).toBe(2);
    expect(body.data.failed).toBe(1);
    expect(body.data.success).toBe(true);
    const failed = body.data.results.find((item) => !item.success);
    expect(failed?.error?.code).toBeTruthy();
    expect(body.data.results.filter((item) => item.success)[0]?.result?.markdown).toContain(
      "OpenScrape",
    );
  });

  it("rejects a batch that exceeds the URL limit", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/v1/batch/scrape",
      payload: {
        urls: Array.from({ length: 51 }, (_, index) => `${fixture.baseUrl}/page-2?i=${index}`),
      },
    });
    expect(response.statusCode).toBe(400);
    expect((response.json() as { error: { code: string } }).error.code).toBe("VALIDATION_ERROR");
  });

  it("reports crawl errors, a status alias and a DELETE alias", async () => {
    const { app } = await start();
    const created = await app.inject({
      method: "POST",
      url: "/v1/crawl",
      payload: {
        url: `${fixture.baseUrl}/private/secret`,
        limit: 1,
        maxDepth: 0,
        sitemap: false,
        respectRobotsTxt: true,
      },
    });
    expect(created.statusCode).toBe(202);
    const id = (created.json() as { data: { id: string } }).data.id;

    for (let attempt = 0; attempt < 100; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const status = await app.inject({ method: "GET", url: `/v1/crawl/${id}/status` });
      expect(status.statusCode).toBe(200);
      const state = (status.json() as { data: { status: string } }).data.status;
      if (["completed", "failed", "cancelled"].includes(state)) break;
    }

    const errors = await app.inject({ method: "GET", url: `/v1/crawl/${id}/errors` });
    expect(errors.statusCode).toBe(200);
    const errorBody = errors.json() as {
      data: { errors: unknown[]; robotsBlocked: string[]; total: number; status: string };
    };
    expect(errorBody.data.status).toBe("completed");
    expect(errorBody.data.robotsBlocked).toContain(`${fixture.baseUrl}/private/secret`);
    expect(errorBody.data.total).toBeGreaterThan(0);

    const deleted = await app.inject({ method: "DELETE", url: `/v1/crawl/${id}` });
    expect(deleted.statusCode).toBe(200);

    const missing = await app.inject({ method: "GET", url: "/v1/crawl/crawl_missing/errors" });
    expect(missing.statusCode).toBe(404);
  });

  it("returns a JSON 404 envelope for unknown routes", async () => {
    const { app } = await start();
    const response = await app.inject({ method: "GET", url: "/v1/does-not-exist" });
    expect(response.statusCode).toBe(404);
    expect((response.json() as { error: { code: string } }).error.code).toBe("NOT_FOUND");
  });
});
