import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

// cheerio is a dependency of apps/mcp-server, not the root workspace package.
const requireFromMcp = createRequire(new URL("../../apps/mcp-server/package.json", import.meta.url));
const cheerio = requireFromMcp("cheerio") as {
  load(html: string): ((selector: string) => { prop(name: string): string | undefined }) & {
    html(): string;
  };
};

describe("HTML parser surrogate handling", () => {
  it("does not crash on consecutive low surrogates (parse5 GHSA-wp8c-jm64-5g84)", () => {
    const html = "<a\uDC00\uDC00\uD83D\uDE00\uDFFF>";
    const $ = cheerio.load(html);
    expect($.html()).toContain("a\uDC00\uDC00\uD83D\uDE00\uDFFF");
  });
});
