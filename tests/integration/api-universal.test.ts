import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer, type ApiServer } from "@openscrape/api";
import { createLogger } from "@openscrape/config";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";
import { testConfig } from "../helpers/config.js";

let fixture: FixtureServer;
const servers: ApiServer[] = [];

async function start(): Promise<ApiServer> {
  const config = testConfig(fixture.port);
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

describe("universal REST endpoints", () => {
  it("POST /v1/metadata returns page metadata fields", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/v1/metadata",
      payload: { url: fixture.baseUrl },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      success: boolean;
      data: { title?: string; status?: number; untrusted?: boolean };
    };
    expect(body.success).toBe(true);
    expect(body.data.title).toBeTruthy();
    expect(body.data.status).toBe(200);
    expect(body.data.untrusted).toBe(true);
  });

  it("POST /v1/sitemap returns discovered entries", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/v1/sitemap",
      payload: { url: fixture.baseUrl, limit: 50 },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      success: boolean;
      data: { entries: unknown[]; count: number; sitemaps: string[] };
    };
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data.entries)).toBe(true);
    expect(body.data.count).toBe(body.data.entries.length);
  });

  it("POST /v1/batch-scrape alias matches /v1/batch/scrape contract", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/v1/batch-scrape",
      payload: { urls: [fixture.baseUrl] },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      success: boolean;
      data: { results: Array<{ success: boolean }> };
    };
    expect(body.success).toBe(true);
    expect(body.data.results).toHaveLength(1);
    expect(body.data.results[0]!.success).toBe(true);
  });

  it("OpenAPI spec lists the universal endpoints", async () => {
    const { app } = await start();
    const openapi = await app.inject({ method: "GET", url: "/openapi.json" });
    expect(openapi.statusCode).toBe(200);
    const spec = openapi.json() as { paths: Record<string, unknown> };
    expect(spec.paths["/v1/metadata"]).toBeTruthy();
    expect(spec.paths["/v1/sitemap"]).toBeTruthy();
    expect(spec.paths["/v1/batch/scrape"]).toBeTruthy();
    expect(spec.paths["/v1/screenshot"]).toBeTruthy();
    expect(spec.paths["/v1/extract"]).toBeTruthy();
  });

  it("rejects invalid metadata requests with structured errors", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/v1/metadata",
      payload: { url: "not a url" },
    });
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    const body = response.json() as { success: boolean; error?: { code?: string } };
    expect(body.success).toBe(false);
    expect(body.error?.code).toBeTruthy();
  });
});
