import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLogger } from "@openscrape/config";
import { createEngine, type OpenScrapeEngine } from "@openscrape/core";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";
import { testConfig } from "../helpers/config.js";

let fixture: FixtureServer;
let engine: OpenScrapeEngine;

beforeAll(async () => {
  fixture = await startFixtureServer();
  const config = testConfig(fixture.port);
  engine = await createEngine({ config, browser: null, logger: createLogger(config) });
});

afterAll(async () => {
  await engine?.close();
  await fixture?.close();
});

describe("change tracking", () => {
  it("reports new, same and changed deterministically with a bounded diff", async () => {
    const setContent = async (text: string) => {
      await fetch(`${fixture.baseUrl}/set-changing?text=${encodeURIComponent(text)}`);
    };
    await setContent("Version: 1");
    const first = await engine.scrape({
      url: `${fixture.baseUrl}/changing`,
      changeTracking: true,
      cache: false,
    });
    expect(first.changeTracking?.changeStatus).toBe("new");
    expect(first.changeTracking?.snapshotStored).toBe(true);
    expect(first.changeTracking?.diff).toBeUndefined();

    const second = await engine.scrape({
      url: `${fixture.baseUrl}/changing`,
      changeTracking: true,
      cache: false,
    });
    expect(second.changeTracking?.changeStatus).toBe("same");
    expect(second.changeTracking?.previousScrapeAt).toBeDefined();

    await setContent("Version: 2");
    const third = await engine.scrape({
      url: `${fixture.baseUrl}/changing`,
      changeTracking: { modes: ["diff"], maxDiffChars: 5000 },
      cache: false,
    });
    expect(third.changeTracking?.changeStatus).toBe("changed");
    expect(third.changeTracking?.diff).toContain("Version: 1");
    expect(third.changeTracking?.diff).toContain("Version: 2");
    expect(third.changeTracking?.note).toContain("does not judge");
  });

  it("does not add tracking data unless requested", async () => {
    const result = await engine.scrape({ url: `${fixture.baseUrl}/about` });
    expect(result.changeTracking).toBeUndefined();
  });
});
