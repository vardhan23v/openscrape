import { describe, expect, it } from "vitest";
import { urlHosts, urlHostname } from "../helpers/url.js";

describe("test URL hostname helper", () => {
  it("accepts http(s) URLs on the exact host or its subdomains", () => {
    expect(urlHosts("https://api.search.brave.com/v1/web/search?q=x", "api.search.brave.com")).toBe(
      true,
    );
    expect(urlHosts("http://example.com/page", "example.com")).toBe(true);
    expect(urlHosts("https://www.iana.org/domains/example", "iana.org")).toBe(true);
    expect(urlHostname("https://example.com/a?b=example.com")).toBe("example.com");
  });

  it("rejects substring matches, lookalike hosts, and non-http schemes", () => {
    expect(urlHosts("https://evil.com/?next=api.search.brave.com", "api.search.brave.com")).toBe(
      false,
    );
    expect(urlHosts("https://api.search.brave.com.evil.com/x", "api.search.brave.com")).toBe(false);
    expect(urlHosts("https://notiana.org/", "iana.org")).toBe(false);
    expect(urlHosts("javascript://api.search.brave.com/%0aalert(1)", "api.search.brave.com")).toBe(
      false,
    );
    expect(urlHosts("file:///etc/passwd", "example.com")).toBe(false);
    expect(urlHosts("not a url", "example.com")).toBe(false);
    expect(urlHostname("data:text/html,<script>alert(1)</script>")).toBeNull();
  });
});
