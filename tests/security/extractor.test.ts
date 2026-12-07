import { describe, expect, it } from "vitest";
import { createExtractorService } from "@openscrape/extractor";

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
