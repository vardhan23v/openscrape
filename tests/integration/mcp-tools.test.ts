import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createBrowserManager, type BrowserManager } from "@openscrape/browser";
import { createMcpServer, type McpServerBundle } from "@openscrape/mcp-server";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";

// Deterministic coverage for the six expansion tools (get_page_links,
// extract_page_outline, get_robots_txt, inspect_url, extract_forms,
// extract_media) against local fixtures only. The custom browser manager
// permits the fixture's loopback port (test-only, same pattern as
// mcp-scrape.test.ts); production SSRF defaults are pinned separately.

let fixture: FixtureServer;
let browser: BrowserManager;
let bundle: McpServerBundle;
let client: Client;
let defaultBundle: McpServerBundle;
let defaultClient: Client;

async function connect(b: McpServerBundle): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await b.server.connect(serverTransport);
  const c = new Client({ name: "mcp-tools-test", version: "1.0.0" });
  await c.connect(clientTransport);
  return c;
}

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
  bundle = createMcpServer({ browser });
  client = await connect(bundle);
  defaultBundle = createMcpServer();
  defaultClient = await connect(defaultBundle);
}, 60_000);

afterAll(async () => {
  await client?.close().catch(() => undefined);
  await defaultClient?.close().catch(() => undefined);
  await bundle?.close().catch(() => undefined);
  await defaultBundle?.close().catch(() => undefined);
  await browser?.close().catch(() => undefined);
  await fixture?.close();
});

async function callTool(c: Client, name: string, args: Record<string, unknown>) {
  const result = await c.callTool({ name, arguments: args });
  const content = result.content as Array<{ type: string; text?: string }>;
  return JSON.parse(content[0]!.text!) as Record<string, any>;
}

describe("get_page_links", () => {
  it("returns normalized deduped links with scope filtering", async () => {
    const out = await callTool(client, "get_page_links", { url: `${fixture.baseUrl}/links-page` });
    expect(out.success).toBe(true);
    const urls = (out.links as Array<{ url: string }>).map((l) => l.url);
    expect(urls).toContain(`${fixture.baseUrl}/about`);
    expect(urls.filter((u) => u === `${fixture.baseUrl}/about`)).toHaveLength(1);
    expect(urls.some((u) => u.includes("utm_source"))).toBe(false);
    expect(urls).toContain("https://external.example.com/page");
    // Protocol-relative URLs inherit the page scheme (http on the fixture).
    expect(urls).toContain("http://cdn.example.com/asset");
    expect(urls.some((u) => u.includes("#fragment"))).toBe(false);

    const internal = await callTool(client, "get_page_links", {
      url: `${fixture.baseUrl}/links-page`,
      scope: "internal",
    });
    expect((internal.links as Array<{ internal: boolean }>).every((l) => l.internal)).toBe(true);
    const external = await callTool(client, "get_page_links", {
      url: `${fixture.baseUrl}/links-page`,
      scope: "external",
    });
    expect((external.links as Array<{ internal: boolean }>).every((l) => !l.internal)).toBe(true);
    expect(external.links.length).toBeGreaterThan(0);
  }, 60_000);

  it("honors limit with truncated flag on a link-heavy page", async () => {
    const out = await callTool(client, "get_page_links", {
      url: `${fixture.baseUrl}/nav-heavy`,
      limit: 5,
    });
    expect(out.success).toBe(true);
    expect(out.returned).toBe(5);
    expect(out.truncated).toBe(true);
    expect(out.count).toBeGreaterThan(5);
  }, 60_000);

  it("blocks private destinations with BLOCKED_URL (default server)", async () => {
    const out = await callTool(defaultClient, "get_page_links", {
      url: "http://localhost:3000/about",
    });
    expect(out.success).toBe(false);
    expect(out.error?.code).toBe("BLOCKED_URL");
  }, 60_000);

  it("times out on a slow page with NAVIGATION_TIMEOUT", async () => {
    const started = Date.now();
    const out = await callTool(client, "get_page_links", {
      url: `${fixture.baseUrl}/slow-render`,
      timeout: 1000,
    });
    expect(out.success).toBe(false);
    expect(out.error?.code).toBe("NAVIGATION_TIMEOUT");
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 60_000);
});

describe("extract_page_outline", () => {
  it("returns leveled headings with ids and honors max_level", async () => {
    const out = await callTool(client, "extract_page_outline", {
      url: `${fixture.baseUrl}/outline-page`,
    });
    expect(out.success).toBe(true);
    const headings = out.headings as Array<{ level: number; text: string; id?: string }>;
    expect(headings).toContainEqual({ level: 1, text: "Main Heading", id: "main-heading" });
    expect(headings.some((h) => h.text === "Subsection" && h.level === 3)).toBe(true);
    expect(headings.some((h) => h.text.trim() === "")).toBe(false);

    const shallow = await callTool(client, "extract_page_outline", {
      url: `${fixture.baseUrl}/outline-page`,
      max_level: 2,
    });
    expect((shallow.headings as Array<{ level: number }>).every((h) => h.level <= 2)).toBe(true);
  }, 60_000);

  it("survives malformed HTML", async () => {
    const out = await callTool(client, "extract_page_outline", {
      url: `${fixture.baseUrl}/malformed`,
    });
    expect(out.success).toBe(true);
    expect((out.headings as Array<{ text: string }>).some((h) => h.text.includes("Malformed"))).toBe(true);
  }, 60_000);
});

describe("get_robots_txt", () => {
  it("fetches robots.txt with parsed sitemaps", async () => {
    const out = await callTool(client, "get_robots_txt", { url: `${fixture.baseUrl}/about` });
    expect(out.success).toBe(true);
    expect(out.exists).toBe(true);
    expect(out.text).toContain("Disallow: /private");
    expect(out.sitemaps).toContain(`${fixture.baseUrl}/sitemap.xml`);
  }, 60_000);
});

describe("inspect_url", () => {
  it("reports final URL after redirect plus title/status", async () => {
    const out = await callTool(client, "inspect_url", { url: `${fixture.baseUrl}/redirect` });
    expect(out.success).toBe(true);
    expect(out.finalUrl).toBe(`${fixture.baseUrl}/about`);
    expect(out.status).toBe(200);
    expect(out.title).toContain("About");
    expect(typeof out.byteLength).toBe("number");
  }, 60_000);

  it("omits robotsAllowed when check_robots is false", async () => {
    const out = await callTool(client, "inspect_url", {
      url: `${fixture.baseUrl}/about`,
      check_robots: false,
    });
    expect(out.success).toBe(true);
    expect("robotsAllowed" in out).toBe(false);
  }, 60_000);

  it("blocks disallowed ports with BLOCKED_URL", async () => {
    const out = await callTool(client, "inspect_url", { url: "http://127.0.0.1:9/down" });
    expect(out.success).toBe(false);
    expect(out.error?.code).toBe("BLOCKED_URL");
  }, 60_000);
});

describe("extract_forms", () => {
  it("describes fields without values and never submits", async () => {
    const out = await callTool(client, "extract_forms", { url: `${fixture.baseUrl}/forms-page` });
    expect(out.success).toBe(true);
    expect(out.count).toBe(2);
    const [signup, lead] = out.forms as Array<Record<string, any>>;
    expect(signup.name).toBe("signup");
    expect(signup.method).toBe("POST");
    expect(signup.action).toBe(`${fixture.baseUrl}/submit-signup`);
    expect(lead.action).toBe("https://external.example.com/lead");

    const fields = signup.fields as Array<Record<string, any>>;
    const email = fields.find((f) => f.name === "email");
    expect(email).toMatchObject({ type: "email", required: true, label: "Email address" });
    const password = fields.find((f) => f.name === "password");
    expect(password?.required).toBe(true);
    expect(password?.label).toContain("Password");
    expect(fields.find((f) => f.name === "csrf_token")?.type).toBe("hidden");
    expect(fields.some((f) => f.name === "go")).toBe(false);
    expect(JSON.stringify(out)).not.toContain("do-not-leak-me");
  }, 60_000);

  it("returns an empty form list for an empty page", async () => {
    const out = await callTool(client, "extract_forms", { url: `${fixture.baseUrl}/empty` });
    expect(out.success).toBe(true);
    expect(out.forms).toEqual([]);
  }, 60_000);
});

describe("extract_media", () => {
  it("lists images, video (with poster), and audio with kinds filter", async () => {
    const out = await callTool(client, "extract_media", { url: `${fixture.baseUrl}/media-page` });
    expect(out.success).toBe(true);
    const media = out.media as Array<Record<string, any>>;
    const byUrl = (suffix: string) => media.find((m) => String(m.url).endsWith(suffix));
    expect(byUrl("/media/photo.jpg")).toMatchObject({ kind: "image", alt: "A photo", width: 640 });
    expect(byUrl("/media/srcset.jpg")?.kind).toBe("image");
    expect(byUrl("/media/picture.jpg")?.kind).toBe("image");
    expect(byUrl("/media/clip.mp4")).toMatchObject({
      kind: "video",
      poster: `${fixture.baseUrl}/media/poster.jpg`,
    });
    expect(byUrl("/media/sound.mp3")?.kind).toBe("audio");

    const videosOnly = await callTool(client, "extract_media", {
      url: `${fixture.baseUrl}/media-page`,
      kinds: ["video"],
    });
    expect((videosOnly.media as Array<{ kind: string }>).every((m) => m.kind === "video")).toBe(true);
    expect(videosOnly.media).toHaveLength(1);
  }, 60_000);
});
