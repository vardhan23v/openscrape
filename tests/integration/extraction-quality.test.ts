import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createBrowserManager, type BrowserManager } from "@openscrape/browser";
import { createExtractorService } from "@openscrape/extractor";
import { createMcpServer, type McpServerBundle } from "@openscrape/mcp-server";
import { extractHtml } from "@openscrape/scraper";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";

// Regression coverage for the 2026-12-15 extraction-quality audit. Corpus
// evaluation lives in scripts/extraction-eval.mjs (`pnpm eval:extraction`);
// these tests pin each fixed behavior deterministically on local inputs.

const BASE = "https://example.com/blog/post";
const LONG = "Body text with enough readable content for extraction. ".repeat(8);
const extractor = createExtractorService();

async function det(html: string, properties: string[]) {
  const extraction = extractHtml(html, BASE);
  const out = await extractor.extract({
    url: BASE,
    html,
    markdown: extraction.cleanMarkdown,
    text: extraction.cleanText,
    structuredData: extraction.structuredData,
    headings: extraction.headings,
    mode: "deterministic",
    schema: {
      type: "object",
      properties: Object.fromEntries(properties.map((p) => [p, { type: "string" }])),
    },
  });
  return out.data as Record<string, unknown>;
}

describe("deterministic schema extraction", () => {
  it("reports confidence as the share of expected fields found", async () => {
    const html = `<!doctype html><html><head><title>Plain Title</title></head><body><main><article><h1>H</h1><p>${LONG}</p></article></main></body></html>`;
    const extraction = extractHtml(html, BASE);
    const out = await extractor.extract({
      url: BASE,
      html,
      markdown: extraction.cleanMarkdown,
      text: extraction.cleanText,
      structuredData: extraction.structuredData,
      headings: extraction.headings,
      mode: "deterministic",
      schema: {
        type: "object",
        required: ["title", "missingField"],
        properties: { title: { type: "string" }, missingField: { type: "string" } },
      },
    });
    expect(out.confidence).toBe(0.5);
  });

  it("finds title from the <title> element when no OG title exists", async () => {
    const html = `<!doctype html><html><head><title>Plain Title</title></head><body><main><article><h1>H</h1><p>${LONG}</p></article></main></body></html>`;
    await expect(det(html, ["title"])).resolves.toMatchObject({ title: "Plain Title" });
  });

  it("prefers og:title for the title field over the <title> tag", async () => {
    const html = `<!doctype html><html><head><title>Tag Title</title><meta property="og:title" content="OG Wins"></head><body><main><article><h1>H</h1><p>${LONG}</p></article></main></body></html>`;
    await expect(det(html, ["title"])).resolves.toMatchObject({ title: "OG Wins" });
  });

  it("reads th/td key-value rows and invents nothing for header rows", async () => {
    const kv = `<!doctype html><html><head><title>KV</title></head><body><table><tr><th>Plan</th><td>Pro</td></tr><tr><th>Price</th><td>49</td></tr></table></body></html>`;
    await expect(det(kv, ["plan", "price"])).resolves.toMatchObject({ plan: "Pro", price: "49" });

    const headerRow = `<!doctype html><html><head><title>T</title></head><body><table><thead><tr><th>Plan</th><th>Price</th></tr></thead><tbody><tr><td>Pro</td><td>49</td></tr></tbody></table></body></html>`;
    const data = await det(headerRow, ["plan"]);
    expect(data.plan).toBeUndefined();
  });
});

describe("JSON-LD parsing", () => {
  it("parses comment-wrapped blocks, isolates malformed ones, and dedupes repeats", () => {
    const html = `<!doctype html><html><head><title>T</title>
      <script type="application/ld+json">{broken,,}</script>
      <script type="application/ld+json"><!-- {"@type":"Article","headline":"Wrapped"} --></script>
      <script type="application/ld+json">{"@type":"Article","headline":"Same"}</script>
      <script type="application/ld+json">{"@type":"Article","headline":"Same"}</script>
      </head><body><main><article><h1>T</h1><p>${LONG}</p></article></main></body></html>`;
    const x = extractHtml(html, BASE);
    expect(x.structuredData.map((s) => s.data.headline)).toEqual(["Wrapped", "Same"]);
  });
});

describe("links and images", () => {
  it("emits normalized URLs (tracking stripped) while deduping", () => {
    const html = `<!doctype html><html><head><title>L</title></head><body><main><article><h1>L</h1><p>${LONG}</p>
      <p><a href="/blog/post?utm_source=x">Tracked</a> <a href="/blog/post">Clean</a></p></article></main></body></html>`;
    const x = extractHtml(html, BASE);
    expect(x.links.filter((l) => l.url === "https://example.com/blog/post")).toHaveLength(1);
    expect(x.links.some((l) => l.url.includes("utm_source"))).toBe(false);
  });

  it("captures srcset-only and picture-source images; missing alt stays absent", () => {
    const html = `<!doctype html><html><head><title>I</title></head><body><main><article><h1>I</h1><p>${LONG}</p>
      <img srcset="/img/a.jpg 1x" alt="A"><img src="/img/noalt.jpg">
      <picture><source srcset="/img/pic.jpg"><img src="/img/fallback.jpg" alt="F"></picture>
      </article></main></body></html>`;
    const x = extractHtml(html, BASE);
    expect(x.images).toContainEqual({ url: "https://example.com/img/a.jpg", alt: "A" });
    expect(x.images.some((i) => i.url === "https://example.com/img/pic.jpg")).toBe(true);
    const noAlt = x.images.find((i) => i.url === "https://example.com/img/noalt.jpg");
    expect(noAlt?.alt).toBeUndefined();
  });
});

describe("text conversion", () => {
  it("separates table cells in plain text and keeps the Markdown table", () => {
    const html = `<!doctype html><html><head><title>T</title></head><body><main><article><h1>T</h1><p>${LONG}</p>
      <table><thead><tr><th>Plan</th><th>Price</th></tr></thead><tbody><tr><td>Free</td><td>0</td></tr></tbody></table>
      </article></main></body></html>`;
    const x = extractHtml(html, BASE);
    expect(x.fullText).toContain("Free 0");
    expect(x.fullText).not.toContain("Free0");
    expect(x.cleanMarkdown).toContain("| Plan | Price |");
  });

  it("returns undefined (not empty string) title fields for an empty page", () => {
    const x = extractHtml("", BASE);
    expect(x.metadata.title).toBeUndefined();
    expect(x.cleanText).toBe("");
    expect(x.structuredData).toEqual([]);
  });
});

describe("metadata og:image", () => {
  it("absolutizes a relative og:image against the page URL", () => {
    const html = `<!doctype html><html><head><title>T</title><meta property="og:image" content="/img/hero.jpg"></head><body><main><article><h1>T</h1><p>${LONG}</p></article></main></body></html>`;
    expect(extractHtml(html, BASE).metadata.ogImage).toBe("https://example.com/img/hero.jpg");
  });
});

// MCP's built-in HTTP scraper only allows ports 80/443 (SSRF policy), so
// against the loopback fixture the tool falls back to the test browser
// manager (which explicitly allows the fixture port) — production
// managers block there too and the original BLOCKED_URL is rethrown
// (pinned at package level above and by mcp.test.ts for scrape_url).
describe("MCP tools against loopback fixture (browser fallback)", () => {
  let fixture: FixtureServer;
  let browser: BrowserManager;
  let bundle: McpServerBundle;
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
    bundle = createMcpServer({ browser });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await bundle.server.connect(serverTransport);
    client = new Client({ name: "extraction-quality-test", version: "1.0.0" });
    await client.connect(clientTransport);
  }, 60_000);

  afterAll(async () => {
    await client?.close().catch(() => undefined);
    await bundle?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await fixture?.close();
  });

  async function callTool(name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as Array<{ type: string; text?: string }>;
    return JSON.parse(content[0]!.text!) as Record<string, any>;
  }

  it("extract_metadata absolutizes og:image via the fallback path", async () => {
    const out = await callTool("extract_metadata", { url: `${fixture.baseUrl}/rich-article` });
    expect(out.success).toBe(true);
    expect(out.openGraph?.image).toBe(`${fixture.baseUrl}/rich.jpg`);
    expect(out.title).toBeTruthy();
  }, 60_000);
});
