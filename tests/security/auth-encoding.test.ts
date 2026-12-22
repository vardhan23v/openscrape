import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer, type ApiServer } from "@openscrape/api";
import { createLogger } from "@openscrape/config";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";
import { testConfig } from "../helpers/config.js";

let fixture: FixtureServer;
let server: ApiServer;
const KEY = "test-key-12345678901234567890"; // >=32 chars is only enforced on env-loaded config; here injected directly

beforeAll(async () => {
  fixture = await startFixtureServer();
  const config = testConfig(fixture.port, {
    auth: { apiKeys: [KEY], required: true },
  });
  server = await buildServer({ config, logger: createLogger(config) });
}, 60_000);

afterAll(async () => {
  await server?.close().catch(() => undefined);
  await fixture?.close();
});

describe("percent-encoded paths must not bypass auth", () => {
  it.each([
    "/%76%31/scrape",
    "/v%31/scrape",
    "/%76%31/map",
    "/%76%32/scrape",
  ])("rejects unauthenticated %s with 401", async (url) => {
    const res = await server.app.inject({
      method: "POST",
      url,
      payload: { url: fixture.baseUrl, includeSitemaps: false },
    });
    expect(res.statusCode).toBe(401);
    expect((res.json() as { error: { code: string } }).error.code).toBe("AUTH_REQUIRED");
  });

  it("allows the same encoded path with a valid key (handler reached)", async () => {
    const res = await server.app.inject({
      method: "POST",
      url: "/%76%31/map",
      payload: { url: fixture.baseUrl, includeSitemaps: false },
      headers: { authorization: `Bearer ${KEY}` },
    });
    expect(res.statusCode).not.toBe(401);
  });

  it("rejects wrong key on encoded path", async () => {
    const res = await server.app.inject({
      method: "POST",
      url: "/v%31/map",
      payload: { url: fixture.baseUrl, includeSitemaps: false },
      headers: { authorization: "Bearer wrong-key-wrong-key-wrong-key-12" },
    });
    expect(res.statusCode).toBe(401);
  });
});
