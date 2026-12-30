import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { extractHtml } from "@openscrape/scraper";

// cheerio is a dependency of apps/mcp-server, not the root workspace package.
const requireFromMcp = createRequire(new URL("../../apps/mcp-server/package.json", import.meta.url));
const cheerio = requireFromMcp("cheerio") as {
  load(html: string): ((selector: string) => { prop(name: string): string | undefined }) & {
    html(): string;
  };
};

describe("deeply nested HTML hardening", () => {
  it("maps stack overflow on deeply nested markup to a coded extraction error", () => {
    const html =
      "<!doctype html><html><head><title>Deep</title></head><body>" +
      "<div>".repeat(20_000) +
      "<p>deep</p>" +
      "</div>".repeat(20_000) +
      "</body></html>";
    expect(() => extractHtml(html, "https://example.com/")).toThrowError(
      expect.objectContaining({ code: "EXTRACTION_ERROR" }),
    );
  });

  it("handles malformed unclosed markup without crashing", () => {
    const html =
      "<!doctype html><html><head><title>Bad</title></head><body>" +
      "<div><span><p>unclosed".repeat(2_000) +
      "</body></html>";
    expect(() => extractHtml(html, "https://example.com/")).not.toThrow(RangeError);
  });
});

describe("HTML parser surrogate handling", () => {
  it("does not crash on consecutive low surrogates (parse5 GHSA-wp8c-jm64-5g84)", () => {
    const html = "<a\uDC00\uDC00\uD83D\uDE00\uDFFF>";
    const $ = cheerio.load(html);
    expect($.html()).toContain("a\uDC00\uDC00\uD83D\uDE00\uDFFF");
  });
});
