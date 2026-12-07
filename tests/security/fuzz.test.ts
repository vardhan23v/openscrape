import { describe, expect, it } from "vitest";
import {
  createGuardedLookup,
  isHostnameAllowed,
  isPrivateAddress,
  parseLooseIPv4,
  validateUrlForFetch,
} from "@openscrape/shared";
import {
  CrawlRequestSchema,
  MapRequestSchema,
  ScrapeRequestSchema,
  SearchRequestSchema,
} from "@openscrape/shared";

const FROBNICATE_HOSTNAMES = [
  "",
  "http://",
  "http:///",
  "://",
  "http://.",
  "http://..",
  "http://0",
  "http://999.999.999.999",
  "http://[::1]:99999/",
  "https://[fe80::1]/",
  "http://[::ffff:127.0.0.1]/",
  "http://[::ffff:169.254.169.254]/",
  "http://localhost.localdomain/",
  "http://127.1/",
  "http://10.0.0.1/",
  "http://192.168.1.1/",
  "http://172.16.0.1/",
  "http://169.254.169.254/latest/meta-data",
];

describe("URL and request property/fuzz hardening", () => {
  it("rejects structurally malformed hostnames deterministically", async () => {
    for (const raw of FROBNICATE_HOSTNAMES) {
      await expect(validateUrlForFetch(raw)).rejects.toBeTruthy();
    }
  });

  it("classifies private and public address families correctly", () => {
    expect(isPrivateAddress("::1")).toBe(true);
    expect(isPrivateAddress("fc00::1")).toBe(true);
    expect(isPrivateAddress("fe80::1")).toBe(true);
    expect(isPrivateAddress("127.0.0.1")).toBe(true);
    expect(isPrivateAddress("169.254.169.254")).toBe(true);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    expect(isPrivateAddress("2606:4700:4700::1111")).toBe(false);
    expect(parseLooseIPv4("127.1")).toBe("127.0.0.1");
  });

  it("resolves host allowlists without DNS access", () => {
    expect(isHostnameAllowed("api.example.com", ["api.example.com"])).toBe(true);
    expect(isHostnameAllowed("evil-api.example.com", ["api.example.com"])).toBe(false);
    expect(isHostnameAllowed("api.example.com", ["*.example.com"])).toBe(true);
  });

  it("rejects arbitrary request inputs at every transport boundary", () => {
    expect(() => ScrapeRequestSchema.parse({ url: 42 })).toThrow();
    expect(() => ScrapeRequestSchema.parse({ url: null })).toThrow();
    expect(() => ScrapeRequestSchema.parse({})).toThrow();
    expect(() => SearchRequestSchema.parse({ query: 12345 })).toThrow();
    expect(() => CrawlRequestSchema.parse({ url: 123 })).toThrow();
    expect(() => MapRequestSchema.parse({ url: 123 })).toThrow();
  });

  it("guards DNS lookups through a re-validating lookup callback", async () => {
    const lookup = createGuardedLookup({ allowPrivateNetwork: false });
    await expect(
      new Promise((resolve, reject) => {
        lookup("10.0.0.5", { all: true }, (error, addresses) => {
          if (error) reject(error);
          else resolve(addresses);
        });
      }),
    ).rejects.toBeTruthy();
  });
});
