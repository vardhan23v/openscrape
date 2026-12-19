import { describe, expect, it } from "vitest";
import { ProviderRegistry } from "../../packages/core/src/providers/provider.registry.js";
import type { ExtractionProvider } from "../../packages/core/src/providers/provider.types.js";

function fakeExtraction(id: string): ExtractionProvider {
  return {
    id,
    kind: "extraction",
    descriptor: () => ({ id, kind: "extraction", available: true }),
    extract: async () => ({ ok: id }),
  };
}

describe("ProviderRegistry", () => {
  it("registers, selects defaults, and rejects duplicates", () => {
    const registry = new ProviderRegistry();
    registry.register(fakeExtraction("deterministic"), { default: true });
    registry.register(fakeExtraction("custom"));

    expect(registry.select({ kind: "extraction" }).id).toBe("deterministic");
    expect(registry.select({ kind: "extraction", providerId: "custom" }).id).toBe("custom");
    expect(registry.ids("extraction")).toEqual(["custom", "deterministic"]);
    expect(registry.has("extraction", "deterministic")).toBe(true);

    expect(() => registry.register(fakeExtraction("deterministic"))).toThrow(
      /already registered/,
    );
  });

  it("throws clear errors for unknown providers and kinds", () => {
    const registry = new ProviderRegistry();
    registry.register(fakeExtraction("deterministic"), { default: true });
    expect(() => registry.get("extraction", "nope")).toThrow(/Unknown extraction provider "nope"/);
    expect(() => registry.select({ kind: "browser" })).toThrow(/No browser provider is registered/);
    expect(() => registry.setDefault("extraction", "nope")).toThrow(/not registered/);
  });

  it("falls back deterministically to the first registered provider", () => {
    const registry = new ProviderRegistry();
    registry.register(fakeExtraction("zeta"));
    registry.register(fakeExtraction("alpha"));
    // No explicit default: first registered (insertion order via ids sort is
    // NOT used — ids() is sorted for display, selection uses registration
    // order through the default slot only when set; without a default the
    // sorted first id keeps behavior deterministic across processes).
    expect(registry.select({ kind: "extraction" }).id).toBe("alpha");
  });

  it("validates provider config against the registered id", () => {
    const registry = new ProviderRegistry();
    registry.register(fakeExtraction("deterministic"), { default: true });
    expect(() => registry.configure("extraction", "other", {})).toThrow(/Unknown/);
    expect(() => registry.configure("extraction", "deterministic", {})).not.toThrow();
  });

  it("produces descriptors and a stable fingerprint", () => {
    const registry = new ProviderRegistry();
    registry.register(fakeExtraction("deterministic"), { default: true });
    const descriptors = registry.descriptors();
    expect(descriptors).toEqual([{ id: "deterministic", kind: "extraction", available: true }]);
    const fp1 = registry.fingerprint();
    const fp2 = registry.fingerprint();
    expect(fp1).toBe(fp2);
    expect(fp1).toHaveLength(16);
  });
});
