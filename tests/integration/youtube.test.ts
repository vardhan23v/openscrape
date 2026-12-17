import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createBrowserManager, type BrowserManager } from "@openscrape/browser";
import { createMcpServer, startHttpMcpServer, type HttpMcpServer, type McpServerBundle } from "@openscrape/mcp-server";
import { parseYouTubeTrendingHtml, trendingUrl } from "../../apps/mcp-server/src/youtube.js";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";

// YouTube adapter + browser page-state + MCP lifecycle coverage.
// Adapter fixtures are inline local HTML in several page structures;
// the live tool test asserts response *shape* only (real trending
// availability depends on region/client and is reported honestly).

const BASE = "https://www.youtube.com/feed/trending";

function ytInitialDataPage(payload: unknown): string {
  return `<!doctype html><html><head><title>Trending</title>
    <script>var ytInitialData = ${JSON.stringify(payload)};</script>
    </head><body><main><h1>Trending</h1></main></body></html>`;
}

const fullRenderer = {
  videoRenderer: {
    videoId: "abcdefghijk",
    title: { runs: [{ text: "First Video" }] },
    longBylineText: {
      runs: [{ text: "Channel One", navigationEndpoint: { browseEndpoint: { canonicalBaseUrl: "/channel/UC111" } } }],
    },
    thumbnail: { thumbnails: [{ url: "https://i.ytimg.com/vi/abcdefghijk/default.jpg" }, { url: "https://i.ytimg.com/vi/abcdefghijk/hq.jpg" }] },
    descriptionSnippet: { runs: [{ text: "First description" }] },
    shortViewCountText: { simpleText: "1.2M views" },
    publishedTimeText: { simpleText: "3 days ago" },
  },
};

describe("parseYouTubeTrendingHtml (ytInitialData)", () => {
  it("extracts rich-grid videoRenderer entries and dedupes by videoId", () => {
    const payload = {
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [{
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [{
                    itemSectionRenderer: {
                      contents: [{
                        richGridRenderer: {
                          contents: [
                            { richItemRenderer: { content: fullRenderer } },
                            { richItemRenderer: { content: fullRenderer } },
                            { richItemRenderer: { content: { videoRenderer: { videoId: "lmnopqrstuv", title: { runs: [{ text: "Second" }] } } } } },
                          ],
                        },
                      }],
                    },
                  }],
                },
              },
            },
          }],
        },
      },
    };
    const parsed = parseYouTubeTrendingHtml(ytInitialDataPage(payload), BASE);
    expect(parsed.source).toBe("ytInitialData");
    expect(parsed.videos).toHaveLength(2);
    expect(parsed.videos[0]).toMatchObject({
      videoId: "abcdefghijk",
      title: "First Video",
      url: "https://www.youtube.com/watch?v=abcdefghijk",
      channelName: "Channel One",
      channelUrl: "https://www.youtube.com/channel/UC111",
      thumbnailUrl: "https://i.ytimg.com/vi/abcdefghijk/hq.jpg",
      description: "First description",
      viewCountText: "1.2M views",
      publishedText: "3 days ago",
    });
    expect(parsed.videos[1]).toMatchObject({ videoId: "lmnopqrstuv", title: "Second" });
    expect(parsed.videos[1]?.channelName).toBeUndefined();
    expect(parsed.missingFields.channelName).toBe(1);
    expect(parsed.missingFields.thumbnailUrl).toBe(1);
  });

  it("extracts from a flat alternate nesting and lockupViewModel shape", () => {
    const payload = {
      contents: [
        { videoRenderer: { videoId: "12345678901", title: { simpleText: "Flat Video" }, viewCountText: { simpleText: "42 views" } } },
        { lockupViewModel: { contentId: "ABCDEFGHIJK", metadata: { title: { content: "Lockup Video" } }, contentImage: { thumbnailViewModel: { image: { sources: [{ url: "https://i.ytimg.com/vi/ABCDEFGHIJK/hq.jpg" }] } } } } },
      ],
    };
    const parsed = parseYouTubeTrendingHtml(ytInitialDataPage(payload), BASE);
    expect(parsed.videos.map((v) => [v.videoId, v.title])).toEqual([
      ["12345678901", "Flat Video"],
      ["ABCDEFGHIJK", "Lockup Video"],
    ]);
    expect(parsed.videos[0]?.viewCountText).toBe("42 views");
    expect(parsed.videos[1]?.thumbnailUrl).toBe("https://i.ytimg.com/vi/ABCDEFGHIJK/hq.jpg");
  });

  it("falls back to DOM when ytInitialData is malformed, and merges both sources", () => {
    const dom = `<ytd-rich-item-renderer><a id="video-title" href="/watch?v=abcdefghijk">Dom Title</a>
      <div id="channel-name"><a href="/channel/UCdom">Dom Channel</a></div>
      <img id="thumbnail" src="https://i.ytimg.com/vi/abcdefghijk/hq.jpg">
      <div id="metadata-line"><span>9.9M views</span><span>1 week ago</span></div>
      </ytd-rich-item-renderer>`;
    const broken = `<!doctype html><html><head><script>var ytInitialData = {broken,,};</script></head><body>${dom}</body></html>`;
    const domOnly = parseYouTubeTrendingHtml(broken, BASE);
    expect(domOnly.source).toBe("dom");
    expect(domOnly.videos[0]).toMatchObject({
      videoId: "abcdefghijk",
      channelName: "Dom Channel",
      channelUrl: "https://www.youtube.com/channel/UCdom",
      viewCountText: "9.9M views",
      publishedText: "1 week ago",
    });

    const mergedPage = ytInitialDataPage({ contents: [{ richItemRenderer: { content: fullRenderer } }] }).replace(
      "</body>",
      `${dom}</body>`,
    );
    const merged = parseYouTubeTrendingHtml(mergedPage, BASE);
    expect(merged.source).toBe("merged");
    expect(merged.videos).toHaveLength(1);
    expect(merged.videos[0]).toMatchObject({ title: "First Video", channelName: "Channel One" });
  });

  it("returns no videos for an empty page without inventing fields", () => {
    const parsed = parseYouTubeTrendingHtml("", BASE);
    expect(parsed.videos).toEqual([]);
    expect(parsed.missingFields).toMatchObject({ channelName: 0 });
  });

  it("builds trending URLs with normalized region codes", () => {
    expect(trendingUrl()).toBe("https://www.youtube.com/feed/trending");
    expect(trendingUrl("DE")).toBe("https://www.youtube.com/feed/trending?gl=DE");
  });
});

describe("browser page-state detection", () => {
  let fixture: FixtureServer;
  let browser: BrowserManager;

  beforeAll(async () => {
    fixture = await startFixtureServer();
    browser = createBrowserManager({
      headless: true,
      timeoutMs: 30_000,
      maxConcurrency: 1,
      blockAds: true,
      allowPrivateNetwork: true,
      allowedPorts: [fixture.port],
    });
  }, 60_000);

  afterAll(async () => {
    await browser?.close().catch(() => undefined);
    await fixture?.close();
  });

  it("flags bot-challenge/login walls and consent walls, and stays quiet on normal pages", async () => {
    const bot = await browser.render({ url: `${fixture.baseUrl}/bot-wall`, timeoutMs: 15_000 });
    expect(bot.diagnostics.pageState.captchaChallenge).toBe(true);
    expect(bot.diagnostics.pageState.loginRequired).toBe(true);

    const consent = await browser.render({ url: `${fixture.baseUrl}/consent-wall`, timeoutMs: 15_000 });
    expect(consent.diagnostics.pageState.consentWall).toBe(true);
    expect(consent.diagnostics.pageState.captchaChallenge).toBe(false);

    const normal = await browser.render({ url: `${fixture.baseUrl}/spa`, timeoutMs: 15_000 });
    expect(normal.diagnostics.pageState).toEqual({
      consentWall: false,
      loginRequired: false,
      captchaChallenge: false,
      unavailable: false,
    });
  }, 60_000);

  it("waitForText reports found/not-found without failing the render", async () => {
    const found = await browser.render({
      url: `${fixture.baseUrl}/spa`,
      timeoutMs: 15_000,
      waitForText: "Rendered SPA",
      selectorTimeoutMs: 10_000,
    });
    expect(found.diagnostics.textFound).toBe(true);

    const missing = await browser.render({
      url: `${fixture.baseUrl}/spa`,
      timeoutMs: 15_000,
      waitForText: "Text that never appears anywhere",
      selectorTimeoutMs: 1000,
    });
    expect(missing.diagnostics.textFound).toBe(false);
    expect(missing.html).toContain("Rendered SPA");
  }, 60_000);
});

describe("youtube_trending tool (live shape)", () => {
  let bundle: McpServerBundle;
  let client: Client;

  beforeAll(async () => {
    bundle = createMcpServer();
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await bundle.server.connect(st);
    client = new Client({ name: "youtube-test", version: "1.0.0" });
    await client.connect(ct);
  }, 60_000);

  afterAll(async () => {
    await client?.close().catch(() => undefined);
    await bundle?.close().catch(() => undefined);
  });

  it("returns structured JSON with honest empty-state warnings when no videos are served", async () => {
    const result = await client.callTool({
      name: "youtube_trending",
      arguments: { region: "us", limit: 5 },
    });
    const content = result.content as Array<{ type: string; text?: string }>;
    const out = JSON.parse(content[0]!.text!) as Record<string, any>;
    expect(out.region).toBe("US");
    expect(Array.isArray(out.videos)).toBe(true);
    expect(out.success).toBe(out.videos.length > 0);
    for (const video of out.videos as Array<Record<string, any>>) {
      expect(video.videoId).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(typeof video.title).toBe("string");
      expect(video.url).toBe(`https://www.youtube.com/watch?v=${video.videoId}`);
    }
    if (!out.success) {
      expect((out.warnings as string[]).length).toBeGreaterThan(0);
    }
    expect(out.untrusted).toBe(true);
  }, 180_000);

  it("rejects malformed region codes at schema validation", async () => {
    // SDK servers surface schema-validation failures either as a thrown
    // McpError or as an isError result — either way the tool must not run.
    const outcome = await client
      .callTool({ name: "youtube_trending", arguments: { region: "USA" } })
      .then(
        (r) => ({ rejected: false as const, result: r }),
        () => ({ rejected: true as const, result: null }),
      );
    if (!outcome.rejected) {
      expect(outcome.result?.isError).toBe(true);
    }
  }, 60_000);
});

describe("MCP Streamable HTTP lifecycle (independent SDK client)", () => {
  let fixture: FixtureServer;
  let browser: BrowserManager;
  let http: HttpMcpServer;
  let client: Client;

  beforeAll(async () => {
    fixture = await startFixtureServer();
    browser = createBrowserManager({
      headless: true,
      timeoutMs: 30_000,
      maxConcurrency: 2,
      blockAds: true,
      allowPrivateNetwork: true,
      allowedPorts: [fixture.port],
    });
    process.env.OPENSCRAPE_MCP_PORT = "0";
    process.env.OPENSCRAPE_MCP_HOST = "127.0.0.1";
    http = await startHttpMcpServer({ browser });
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${http.port}/mcp`));
    client = new Client({ name: "lifecycle-test", version: "1.0.0" });
    await client.connect(transport);
  }, 60_000);

  afterAll(async () => {
    await client?.close().catch(() => undefined);
    await http?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await fixture?.close();
    delete process.env.OPENSCRAPE_MCP_PORT;
    delete process.env.OPENSCRAPE_MCP_HOST;
  });

  it("initializes, lists tools (incl. youtube_trending), calls a tool, and shuts down cleanly", async () => {
    expect(client.getServerVersion()?.name).toBe("openscrape");
    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name);
    expect(names).toContain("youtube_trending");
    expect(names).toHaveLength(14);

    const result = await client.callTool({
      name: "get_page_links",
      arguments: { url: `${fixture.baseUrl}/links-page`, limit: 3 },
    });
    const content = result.content as Array<{ type: string; text?: string }>;
    const out = JSON.parse(content[0]!.text!) as Record<string, any>;
    expect(out.success).toBe(true);
    expect(out.returned).toBe(3);

    await expect(fetch(`http://127.0.0.1:${http.port}/health`)).resolves.toMatchObject({ status: 200 });
  }, 120_000);

  it("close() resolves and is idempotent", async () => {
    await client.close().catch(() => undefined);
    await http.close();
    await http.close();
  }, 60_000);
});
