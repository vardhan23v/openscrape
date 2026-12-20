import { describe, expect, it } from "vitest";
import { createExtractorService } from "@openscrape/extractor";
import { extractHtml } from "@openscrape/scraper";

describe("extractor input hardening", () => {
  it("does not let schema keys break out of CSS attribute selectors", async () => {
    const extractor = createExtractorService();
    const result = await extractor.extract({
      url: "https://example.com/",
      html: `
        <html><body>
          <div id="secret">should not be selected</div>
          <p data-field="safe">safe value</p>
        </body></html>
      `,
      mode: "deterministic",
      schema: {
        type: "object",
        properties: {
          'safe"] , #secret , [data-x="': { type: "string" },
          safe: { type: "string" },
        },
      },
    });
    expect(result.data).toMatchObject({ safe: "safe value" });
    expect(JSON.stringify(result.data)).not.toContain("should not be selected");
  });

  it("drops scalar values that cannot satisfy an object schema", async () => {
    const extractor = createExtractorService();
    const result = await extractor.extract({
      url: "https://example.com/",
      html: `<html><body><div data-field="offer">just text</div></body></html>`,
      mode: "deterministic",
      schema: {
        type: "object",
        properties: {
          offer: { type: "object", properties: { price: { type: "string" } } },
        },
      },
    });
    expect(result.data).toEqual({});
  });
});

describe("oversized JSON-LD entities input", () => {
  it("bounds entries, dedupes, and survives deep @graph nesting across ~1000 blocks", async () => {
    const script = (value: unknown) =>
      `<script type="application/ld+json">${JSON.stringify(value)}</script>`;

    const graphBlock = {
      "@context": "https://schema.org",
      "@graph": Array.from({ length: 1000 }, (_, i) => ({
        "@type": "Product",
        name: `Graph product ${i}`,
      })),
    };
    let deep: Record<string, unknown> = {
      "@type": "Article",
      headline: "Deep bottom",
    };
    for (let i = 0; i < 200; i += 1) {
      deep = { "@context": "https://schema.org", "@graph": [deep] };
    }
    const duplicate = { "@type": "Article", headline: "Same headline" };
    const blocks = [
      script(deep),
      script(graphBlock),
      ...Array.from({ length: 499 }, () => script(duplicate)),
      ...Array.from({ length: 499 }, (_, i) =>
        script({ "@type": "Product", name: `Unique product ${i}` }),
      ),
    ];
    expect(blocks).toHaveLength(1000);

    const html = `<!doctype html><html><head><title>Adversarial</title>${blocks.join("")}</head><body><main><article><h1>Adversarial</h1><p>${"Readable body text for extraction. ".repeat(10)}</p></article></main></body></html>`;

    const started = performance.now();
    const extraction = extractHtml(html, "https://example.com/adversarial");
    const elapsedMs = performance.now() - started;

    expect(elapsedMs).toBeLessThan(10_000);
    expect(extraction.structuredData.length).toBeLessThanOrEqual(50);
    expect(extraction.structuredData.length).toBeGreaterThan(0);
    const fingerprints = extraction.structuredData.map((entry) =>
      JSON.stringify(entry.data),
    );
    expect(new Set(fingerprints).size).toBe(fingerprints.length);
    expect(JSON.stringify(extraction.structuredData).length).toBeLessThan(100_000);
    expect(extraction.warnings.length).toBeLessThanOrEqual(3);
    for (const warning of extraction.warnings) {
      expect(warning.length).toBeLessThan(200);
    }

    const extractor = createExtractorService();
    const extractStarted = performance.now();
    const result = await extractor.extract({
      url: "https://example.com/adversarial",
      html,
      structuredData: extraction.structuredData,
      mode: "deterministic",
      schema: {
        type: "object",
        properties: { name: { type: "string" } },
      },
    });
    expect(performance.now() - extractStarted).toBeLessThan(10_000);
    expect(result.warnings.length).toBeLessThanOrEqual(3);
  });
});
