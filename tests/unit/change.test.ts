import { describe, expect, it } from "vitest";
import { createTextDiff } from "@openscrape/core";

describe("change tracking diff", () => {
  it("returns an empty diff for identical content", () => {
    expect(createTextDiff("a\nb\nc", "a\nb\nc", 10_000)).toBe("");
  });

  it("shows removed and added lines around the change", () => {
    const diff = createTextDiff("title\nversion 1\nfooter", "title\nversion 2\nfooter", 10_000);
    expect(diff).toContain("-version 1");
    expect(diff).toContain("+version 2");
    expect(diff).toContain("@@");
  });

  it("bounds the diff size", () => {
    const diff = createTextDiff("a\nb", "a\nc", 12);
    expect(diff).toContain("truncated");
    expect(diff.length).toBeLessThan(100);
  });
});
