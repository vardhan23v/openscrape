import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createBrowserManager, type BrowserManager } from "@openscrape/browser";
import { extractEntities } from "@openscrape/extractor";
import { createMcpServer, type McpServerBundle } from "@openscrape/mcp-server";
import { extractHtml, parsePdfPageSelection } from "@openscrape/scraper";
import { loadConfig } from "@openscrape/config";
import { createEngine } from "@openscrape/core";
import { startFixtureServer, type FixtureServer } from "../fixtures/server.js";

// Phase 1 core-intelligence regressions: typed product/article/job
// entities, table/code fidelity, PDF page selection. Deterministic,
// fixture-local only.

const BASE = "https://example.com/page";

async function entitiesFromHtml(html: string, kind: "product" | "article" | "jobPosting") {
  const x = extractHtml(html, BASE);
  return extractEntities(
    {
      html,
      structuredData: x.structuredData,
      metadata: x.metadata as Record<string, unknown>,
      title: x.title,
      cleanText: x.cleanText,
      headings: x.headings,
      canonicalUrl: x.canonicalUrl,
      baseUrl: BASE,
    },
    kind,
  );
}

describe("product entity", () => {
  const productJsonLd = {
    "@type": "Product",
    name: "Widget Pro",
    sku: "W-100",
    gtin13: "4006381333931",
    brand: { "@type": "Brand", name: "Acme" },
    image: ["/img/front.jpg", "https://cdn.example.com/back.jpg"],
    offers: { "@type": "Offer", price: "49.99", priceCurrency: "USD", availability: "https://schema.org/InStock" },
    aggregateRating: { "@type": "AggregateRating", ratingValue: "4.8", reviewCount: "120" },
  };
  const html = `<!doctype html><html><head><title>Widget Pro</title>
    <script type="application/ld+json">${JSON.stringify(productJsonLd)}</script></head>
    <body><main><article><h1>Widget Pro</h1></article></main></body></html>`;

  it("extracts typed fields with json-ld provenance", async () => {
    const { entities } = await entitiesFromHtml(html, "product");
    expect(entities).toHaveLength(1);
    expect(entities[0]).toMatchObject({
      kind: "product",
      sourceType: "Product",
      fields: {
        name: "Widget Pro",
        sku: "W-100",
        gtin: "4006381333931",
        brand: "Acme",
        price: 49.99,
        priceCurrency: "USD",
        availability: "https://schema.org/InStock",
        ratingValue: 4.8,
        reviewCount: 120,
      },
    });
    expect(entities[0]?.fields.images).toEqual([
      "https://example.com/img/front.jpg",
      "https://cdn.example.com/back.jpg",
    ]);
    expect(entities[0]?.provenance.price).toBe("json-ld");
  });

  it("dedupes identical products from duplicated blocks", async () => {
    const dup = html.replace(
      "</head>",
      `<script type="application/ld+json">${JSON.stringify(productJsonLd)}</script></head>`,
    );
    const { entities } = await entitiesFromHtml(dup, "product");
    expect(entities).toHaveLength(1);
  });

  it("extracts variants only when explicitly present", async () => {
    const withVariants = {
      ...productJsonLd,
      hasVariant: [
        { "@type": "Product", name: "Widget Pro Small", sku: "W-100-S", offers: { price: "39.99", priceCurrency: "USD" } },
      ],
    };
    const h = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify(withVariants)}</script></head><body></body></html>`;
    const { entities } = await entitiesFromHtml(h, "product");
    expect(entities[0]?.fields.variants).toEqual([
      { name: "Widget Pro Small", sku: "W-100-S", price: 39.99, priceCurrency: "USD" },
    ]);
  });
});

describe("article entity", () => {
  it("extracts NewsArticle fields incl. author/publisher/dates", async () => {
    const html = `<!doctype html><html><head><title>Headline</title>
      <script type="application/ld+json">${JSON.stringify({
        "@type": "NewsArticle",
        headline: "Big Story",
        author: { "@type": "Person", name: "Grace Hopper" },
        publisher: { "@type": "Organization", name: "Daily Fixture" },
        datePublished: "2026-01-02",
        dateModified: "2026-01-03",
        description: "A story.",
        image: "/img/story.jpg",
        url: "https://example.com/story",
      })}</script></head><body><p>body</p></body></html>`;
    const { entities } = await entitiesFromHtml(html, "article");
    expect(entities[0]?.fields).toMatchObject({
      headline: "Big Story",
      author: "Grace Hopper",
      publisher: "Daily Fixture",
      datePublished: "2026-01-02",
      dateModified: "2026-01-03",
      canonicalUrl: "https://example.com/story",
    });
    expect(entities[0]?.fields.images).toEqual(["https://example.com/img/story.jpg"]);
  });

  it("omits rather than invents fields absent from the source", async () => {
    const html = `<!doctype html><html><head><title>Plain</title></head><body><p>nothing structured</p></body></html>`;
    const { entities, warnings } = await entitiesFromHtml(html, "article");
    // A bare HTML title is not article evidence; no entity is fabricated.
    expect(entities).toHaveLength(0);
    expect(warnings.some((w) => w.includes("No JSON-LD"))).toBe(true);
  });
});

describe("job posting entity", () => {
  it("extracts org/type/location/salary/dates and explicit remote only", async () => {
    const html = `<!doctype html><html><head><title>Engineer</title>
      <script type="application/ld+json">${JSON.stringify({
        "@type": "JobPosting",
        title: "Senior Engineer",
        hiringOrganization: { "@type": "Organization", name: "Acme Co" },
        employmentType: "FULL_TIME",
        jobLocationType: "TELECOMMUTE",
        jobLocation: { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: "Berlin", addressCountry: "DE" } },
        baseSalary: { "@type": "MonetaryAmount", currency: "EUR", value: { "@type": "QuantitativeValue", minValue: 60000, maxValue: 80000, unitText: "YEAR" } },
        datePosted: "2026-01-05",
        validThrough: "2026-02-05",
        skills: ["TypeScript", "Node.js"],
      })}</script></head><body></body></html>`;
    const { entities } = await entitiesFromHtml(html, "jobPosting");
    expect(entities[0]?.fields).toMatchObject({
      title: "Senior Engineer",
      hiringOrganization: "Acme Co",
      employmentType: ["FULL_TIME"],
      jobLocation: ["Berlin, DE"],
      remote: true,
      salaryMin: 60000,
      salaryMax: 80000,
      salaryCurrency: "EUR",
      salaryUnit: "YEAR",
      datePosted: "2026-01-05",
      validThrough: "2026-02-05",
      skills: ["TypeScript", "Node.js"],
    });
  });

  it("does not guess remote eligibility when the source is silent", async () => {
    const html = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
      "@type": "JobPosting",
      title: "Onsite Role",
      hiringOrganization: { name: "Studio" },
    })}</script></head><body></body></html>`;
    const { entities } = await entitiesFromHtml(html, "jobPosting");
    expect(entities[0]?.fields.remote).toBeUndefined();
    expect(entities[0]?.fields.salaryMin).toBeUndefined();
  });
});

describe("microdata product fallback", () => {
  it("reads itemprop values when JSON-LD is absent", async () => {
    const html = `<!doctype html><html itemscope itemtype="https://schema.org/Product"><head><title>Micro</title></head>
      <body><h1 itemprop="name">Micro Widget</h1>
      <span itemprop="brand" itemscope itemtype="https://schema.org/Brand"><span itemprop="name">MicroBrand</span></span>
      <span itemprop="sku">M-9</span>
      <div itemprop="offers" itemscope><meta itemprop="priceCurrency" content="EUR"><span itemprop="price">19.50</span></div>
      </body></html>`;
    const { entities } = await entitiesFromHtml(html, "product");
    expect(entities[0]?.fields).toMatchObject({
      name: "Micro Widget",
      brand: "MicroBrand",
      sku: "M-9",
      price: 19.5,
      priceCurrency: "EUR",
    });
    expect(entities[0]?.provenance.brand).toBe("microdata");
  });
});

describe("table and code fidelity", () => {
  const html = `<!doctype html><html><head><title>T</title></head><body><main><article><h1>T</h1>
    <p>${"Body text for readability evaluation purposes today. ".repeat(6)}</p>
    <table><thead><tr><th colspan="2">Group</th><th rowspan="2">Solo</th></tr><tr><th>A</th><th>B</th></tr></thead>
    <tbody><tr><td>1</td><td></td><td rowspan="2">span</td></tr><tr><td>2</td><td>x</td></tr></tbody></table>
    <pre><code class="language-python">def f( x ):
    return  x + 1</code></pre>
    <p>Run <code>npm install</code> now.</p>
    </article></main></body></html>`;

  it("expands colspan/rowspan into a rectangular GFM grid", () => {
    const x = extractHtml(html, BASE);
    const md = x.cleanMarkdown;
    expect(md).toContain("| Group | Group | Solo |");
    expect(md).toContain("| 1 |  | span |");
    expect(md).toContain("| 2 | x | span |");
  });

  it("preserves code language fences and indentation", () => {
    const x = extractHtml(html, BASE);
    expect(x.cleanMarkdown).toContain("```python\ndef f( x ):\n    return  x + 1\n```");
    expect(x.cleanMarkdown).toContain("`npm install`");
  });
});

describe("audit regressions (2026-12-21)", () => {
  it("clamps hostile colspan/rowspan instead of OOMing", () => {
    const html = `<!doctype html><html><head><title>T</title></head><body><main><article><h1>T</h1>
      <p>${"Body text for readability evaluation purposes today. ".repeat(6)}</p>
      <table><tr><td colspan="1000000">wide</td><td rowspan="1000000">tall</td></tr><tr><td>a</td></tr></table>
      </article></main></body></html>`;
    const started = Date.now();
    const x = extractHtml(html, BASE);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(x.cleanMarkdown.length).toBeLessThan(200_000);
    expect(x.cleanMarkdown).toContain("wide");
  });

  it("falls back to plain text when aggregate expanded cells exceed the budget", () => {
    // 200 rows × colspan=100 (per-cell clamp) = 20,000 expanded cells,
    // crossing the 10,000-cell aggregate budget -> plain-text fallback.
    const rows = Array.from({ length: 200 }, () => `<tr><td colspan="100">wide</td></tr>`).join("");
    const html = `<!doctype html><html><head><title>T</title></head><body><main><article><h1>T</h1>
      <p>${"Body text for readability evaluation purposes today. ".repeat(6)}</p>
      <table>${rows}</table>
      </article></main></body></html>`;
    const started = Date.now();
    const x = extractHtml(html, BASE);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(x.cleanMarkdown).toContain("wide");
    const tableLines = x.cleanMarkdown.split("\n").filter((l) => l.startsWith("|"));
    expect(tableLines).toHaveLength(0);
  });

  it("rejects negative prices and out-of-range ratings", async () => {
    const html = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
      "@type": "Product", name: "X",
      offers: { price: "-5", priceCurrency: "USD" },
      aggregateRating: { ratingValue: "9.9", reviewCount: "-3" },
    })}</script></head><body></body></html>`;
    const { entities } = await entitiesFromHtml(html, "product");
    expect(entities[0]?.fields.price).toBeUndefined();
    expect(entities[0]?.fields.reviewCount).toBeUndefined();
    // ratingValue 9.9 is source-provided; kept (documented non-clamp for ratings scale ambiguity)
    expect(entities[0]?.fields.ratingValue).toBe(9.9);
  });

  it("does not treat null applicantLocationRequirements as remote", async () => {
    const html = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
      "@type": "JobPosting", title: "T", applicantLocationRequirements: null,
    })}</script></head><body></body></html>`;
    const { entities } = await entitiesFromHtml(html, "jobPosting");
    expect(entities[0]?.fields.remote).toBeUndefined();
  });

  it("keeps nested-table rows out of the parent grid", () => {
    const html = `<!doctype html><html><head><title>T</title></head><body><main><article><h1>T</h1>
      <p>${"Body text for readability evaluation purposes today. ".repeat(6)}</p>
      <table><tr><th>H1</th><th>H2</th></tr><tr><td>a</td><td><table><tr><td>inner</td></tr></table></td></tr></table>
      </article></main></body></html>`;
    const x = extractHtml(html, BASE);
    const tableLines = x.cleanMarkdown.split("\n").filter((l) => l.startsWith("|"));
    // header + separator + 1 body row = 3 lines (inner row must not appear)
    expect(tableLines.length).toBeLessThanOrEqual(3);
  });
});

describe("review regressions (2026-12-21)", () => {
  it("rejects zero-based PDF ranges and exposes selected-page metadata", () => {
    const selection = parsePdfPageSelection("0-2", 10);
    expect(selection.pages).toEqual([]);
    expect(selection.warnings.join(" ")).toContain("1-based");
  });

  it("does not fabricate remote eligibility from empty, false, or NOT_REMOTE markers", async () => {
    for (const marker of ["", [], false, "NOT_REMOTE"]) {
      const html = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
        "@type": "JobPosting",
        title: "Role",
        applicantLocationRequirements: marker,
        jobLocationType: marker === "NOT_REMOTE" ? "NOT_REMOTE" : undefined,
      })}</script></head><body></body></html>`;
      const { entities } = await entitiesFromHtml(html, "jobPosting");
      expect(entities[0]?.fields.remote).toBeUndefined();
    }
  });

  it("omits inverted salary bounds instead of presenting an impossible range", async () => {
    const html = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
      "@type": "JobPosting",
      title: "Role",
      baseSalary: { currency: "USD", value: { minValue: 90000, maxValue: 10000, unitText: "YEAR" } },
    })}</script></head><body></body></html>`;
    const { entities } = await entitiesFromHtml(html, "jobPosting");
    expect(entities[0]?.fields.salaryMin).toBeUndefined();
    expect(entities[0]?.fields.salaryMax).toBeUndefined();
    expect(entities[0]?.fields.salaryCurrency).toBe("USD");
  });

  it("does not create a product from a page title or unrelated microdata", async () => {
    const titleOnly = await entitiesFromHtml(
      `<!doctype html><html><head><title>Acme Annual Report</title></head><body><p>Report</p></body></html>`,
      "product",
    );
    expect(titleOnly.entities).toHaveLength(0);

    const unrelated = await entitiesFromHtml(
      `<!doctype html><html><body><div itemscope itemtype="https://schema.org/Person"><span itemprop="name">Bob</span></div></body></html>`,
      "product",
    );
    expect(unrelated.entities).toHaveLength(0);
  });

  it("scopes microdata to the matching itemtype subtree", async () => {
    const html = `<!doctype html><html><body>
      <div itemscope itemtype="https://schema.org/Person"><span itemprop="name">Wrong Person</span></div>
      <div itemscope itemtype="https://schema.org/Product"><span itemprop="name">Scoped Widget</span><span itemprop="sku">S-1</span></div>
      </body></html>`;
    const { entities } = await entitiesFromHtml(html, "product");
    expect(entities).toHaveLength(1);
    expect(entities[0]?.fields).toMatchObject({ name: "Scoped Widget", sku: "S-1" });
    expect(entities[0]?.provenance).toMatchObject({ name: "microdata", sku: "microdata" });
  });

  it("does not leak unresolved @id references as names", async () => {
    const html = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
      "@type": "Product",
      name: "Widget",
      brand: "#brand-42",
      aggregateRating: "#rating-42",
    })}</script></head><body></body></html>`;
    const { entities } = await entitiesFromHtml(html, "product");
    expect(entities[0]?.fields.brand).toBeUndefined();
    expect(entities[0]?.fields.ratingValue).toBeUndefined();
  });

  it("does not duplicate declared variants as standalone entities", async () => {
    const withVariants = {
      "@type": "Product",
      name: "Widget Pro",
      sku: "W-100",
      hasVariant: [
        { "@type": "Product", name: "Widget Pro Small", sku: "W-100-S", offers: { price: "39.99", priceCurrency: "USD" } },
      ],
    };
    const html = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify(withVariants)}</script></head><body></body></html>`;
    const { entities } = await entitiesFromHtml(html, "product");
    expect(entities).toHaveLength(1);
    expect(entities[0]?.fields.variants).toHaveLength(1);
  });

  it("bounds expanded table grids and keeps empty spanned cells aligned", () => {
    const body = "Body text for readability evaluation purposes today. ".repeat(6);
    const hostile = `<!doctype html><html><head><title>T</title></head><body><main><article><h1>T</h1><p>${body}</p><table>${Array.from({ length: 300 }, () => `<tr><td colspan="100" rowspan="100">cell</td></tr>`).join("")}</table></article></main></body></html>`;
    const huge = extractHtml(hostile, BASE);
    expect(huge.cleanMarkdown.length).toBeLessThan(200_000);

    const emptySpan = `<!doctype html><html><head><title>T</title></head><body><main><article><h1>T</h1><p>${body}</p><table><tr><td rowspan="2"></td><td>1</td></tr><tr><td>2</td></tr></table></article></main></body></html>`;
    const aligned = extractHtml(emptySpan, BASE);
    expect(aligned.cleanMarkdown).toContain("|  | 2 |");
  });

  it("keeps triple-backtick code inside a longer fence", () => {
    const body = "Body text for readability evaluation purposes today. ".repeat(6);
    const html = `<!doctype html><html><head><title>T</title></head><body><main><article><h1>T</h1><p>${body}</p><pre><code class="language-text">before\n\`\`\`\n# INJECTED HEADING\nafter</code></pre></article></main></body></html>`;
    const x = extractHtml(html, BASE);
    expect(x.cleanMarkdown).toContain("````text\nbefore\n```\n# INJECTED HEADING\nafter\n````");
  });
});

describe("PDF page selection parsing", () => {
  it("parses ranges, singles, arrays, and clamps beyond document", () => {
    expect(parsePdfPageSelection("1-3,5", 10).pages).toEqual([1, 2, 3, 5]);
    expect(parsePdfPageSelection([2, 4], 10).pages).toEqual([2, 4]);
    expect(parsePdfPageSelection("8-12", 10).pages).toEqual([8, 9, 10]);
    expect(parsePdfPageSelection("11", 10).warnings.join(" ")).toContain("beyond");
    expect(parsePdfPageSelection("0", 10).pages).toEqual([]);
    expect(parsePdfPageSelection("0", 10).warnings.join(" ")).toContain("0");
    expect(parsePdfPageSelection("3-1", 10).pages).toEqual([]);
    expect(parsePdfPageSelection(undefined, 3).pages).toEqual([1, 2, 3]);
  });
});

describe("engine scrape cache (review regression)", () => {
  it("keys cached PDF scrapes by pdfPages selection", async () => {
    const localFixture = await startFixtureServer();
    const config = loadConfig({
      OPENSCRAPE_SKIP_DOTENV: "true",
      OPENSCRAPE_ENV: "test",
      OPENSCRAPE_LOG_LEVEL: "silent",
      OPENSCRAPE_STORAGE: "memory",
      OPENSCRAPE_BROWSER_ENABLED: "false",
      OPENSCRAPE_ALLOW_PRIVATE_NETWORK: "true",
      OPENSCRAPE_ALLOWED_PORTS: String(localFixture.port),
      OPENSCRAPE_ALLOWED_HOSTS: "127.0.0.1",
      OPENSCRAPE_RESPECT_ROBOTS: "false",
    });
    const engine = await createEngine({ config });
    try {
      const first = await engine.scrape({
        url: `${localFixture.baseUrl}/pdf`,
        formats: ["markdown", "json"],
        cache: true,
        pdfPages: "1",
      });
      const second = await engine.scrape({
        url: `${localFixture.baseUrl}/pdf`,
        formats: ["markdown", "json"],
        cache: true,
        pdfPages: "2-3",
      });
      expect(first.json?.selectedPages).toEqual([1]);
      expect(second.json?.selectedPages).toEqual([]);
      expect(second.cached).toBe(false);
    } finally {
      await engine.close();
      await localFixture.close();
    }
  }, 60_000);
});

describe("MCP extract_structured entity mode", () => {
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
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await bundle.server.connect(st);
    client = new Client({ name: "phase1-test", version: "1.0.0" });
    await client.connect(ct);
  }, 60_000);

  afterAll(async () => {
    await client?.close().catch(() => undefined);
    await bundle?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await fixture?.close();
  });

  async function callEntity(args: Record<string, unknown>) {
    const result = await client.callTool({ name: "extract_structured", arguments: args });
    const content = result.content as Array<{ type: string; text?: string }>;
    return JSON.parse(content[0]!.text!) as Record<string, any>;
  }

  it("returns a typed product entity with provenance", async () => {
    const out = await callEntity({ url: `${fixture.baseUrl}/product-page`, entity: "product" });
    expect(out.success).toBe(true);
    expect(out.entity).toBe("product");
    expect(out.entities[0].fields).toMatchObject({
      name: "Widget Pro",
      sku: "W-100",
      gtin: "4006381333931",
      price: 49.99,
      priceCurrency: "USD",
    });
    expect(out.entities[0].provenance.price).toBe("json-ld");
  }, 60_000);

  it("returns typed article and job entities", async () => {
    const article = await callEntity({ url: `${fixture.baseUrl}/article-page`, entity: "article" });
    expect(article.entities[0].fields).toMatchObject({
      headline: "Article Headline",
      author: "Grace Hopper",
      publisher: "Daily Fixture",
    });
    const job = await callEntity({ url: `${fixture.baseUrl}/job-page`, entity: "job_posting" });
    expect(job.entities[0].fields).toMatchObject({
      title: "Senior Engineer",
      hiringOrganization: "Acme Co",
      remote: true,
      salaryMin: 60000,
    });
  }, 60_000);

  it("keeps the generic schema path unchanged when entity is omitted", async () => {
    const out = await callEntity({
      url: `${fixture.baseUrl}/product-page`,
      schema: { type: "object", properties: { name: { type: "string" } } },
    });
    expect(out.success).toBe(true);
    expect(out.data).toMatchObject({ name: "Widget Pro" });
    expect(out.entity).toBeUndefined();
  }, 60_000);

  it("rejects entity combined with schema", async () => {
    const out = await callEntity({
      url: `${fixture.baseUrl}/product-page`,
      entity: "product",
      schema: { type: "object", properties: { name: { type: "string" } } },
    });
    expect(out.success).toBe(false);
    expect(out.error?.code).toBe("INVALID_SCHEMA");
  }, 60_000);
});
