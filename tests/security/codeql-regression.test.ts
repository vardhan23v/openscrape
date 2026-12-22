import { describe, expect, it, vi } from "vitest";
import { OpenScrapeClient } from "@openscrape/sdk";
import { compactMarkdown, extractHtml } from "@openscrape/scraper";
import { isBlockedHostname, MAX_QUEUE_TIMEOUT_MS, MAX_SLEEP_MS, Semaphore, sleep } from "@openscrape/shared";

// Regression tests for the CodeQL alerts remediated on
// fix/codeql-12-security-alerts: polynomial regexes, unbounded durations,
// markdown escaping, comment-end filtering, and parsed URL scheme checks.

const LONG = "Body text with enough readable content for extraction. ".repeat(8);

describe("polynomial regex remediation", () => {
  it("strips trailing dots from long hostile hostnames quickly", () => {
    const started = performance.now();
    expect(isBlockedHostname(`${"a".repeat(200_000)}...`)).toBe(false);
    expect(isBlockedHostname("localhost....")).toBe(true);
    expect(isBlockedHostname("metadata.google.internal...")).toBe(true);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("compacts markdown trailing whitespace without regex backtracking", () => {
    const input = `# Title   \n${"word ".repeat(20_000)} \n\`\`\`js\nconst x = 1;   \n\`\`\`\n`;
    const started = performance.now();
    const out = compactMarkdown(input);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(out.split("\n")[0]).toBe("# Title");
    expect(out).toContain("const x = 1;   "); // fenced blocks stay byte-for-byte
    // Long space runs not followed by punctuation: /\s+([,.;:!?])/ was
    // quadratic here (js/polynomial-redos at html.ts:841).
    const hostile = `a${" ".repeat(50_000)}b, c${" ".repeat(50_000)}. d`;
    const started2 = performance.now();
    const out2 = compactMarkdown(hostile);
    expect(performance.now() - started2).toBeLessThan(1000);
    expect(out2).toBe("a b, c. d");
  });

  it("strips trailing slashes from a baseUrl with thousands of them", async () => {
    const seen: string[] = [];
    const client = new OpenScrapeClient({
      baseUrl: `https://api.example.com/${"/".repeat(50_000)}`,
      fetch: (async (input: RequestInfo | URL) => {
        seen.push(String(input));
        return new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof globalThis.fetch,
    });
    const started = performance.now();
    await client.health();
    expect(performance.now() - started).toBeLessThan(1000);
    expect(seen[0]).toBe("https://api.example.com/v1/health");
  });
});

describe("resource exhaustion bounds", () => {
  it("clamps sleep() to MAX_SLEEP_MS", async () => {
    vi.useFakeTimers();
    try {
      let resolved = false;
      const pending = sleep(Number.MAX_SAFE_INTEGER).then(() => {
        resolved = true;
      });
      await vi.advanceTimersByTimeAsync(MAX_SLEEP_MS - 1);
      expect(resolved).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(resolved).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clamps semaphore queue timeouts to MAX_QUEUE_TIMEOUT_MS", async () => {
    vi.useFakeTimers();
    try {
      const semaphore = new Semaphore(1);
      const release = await semaphore.acquire();
      const pending = semaphore.acquire({ queueTimeoutMs: Number.MAX_SAFE_INTEGER });
      const asserted = expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
      await vi.advanceTimersByTimeAsync(MAX_QUEUE_TIMEOUT_MS);
      await asserted;
      release();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("markdown table cell escaping", () => {
  it("escapes pipes as the &#124; entity instead of backslash escapes", () => {
    const html = "<table><tr><td>a|b</td><td>c \\ d</td></tr></table>";
    const { fullMarkdown } = extractHtml(html, "https://example.com/");
    expect(fullMarkdown).toContain("&#124;");
    expect(fullMarkdown).not.toContain("\\|");
  });
});

describe("HTML comment end filtering (JSON-LD wrapper)", () => {
  it("parses JSON-LD wrapped in <!-- ... --!> as well as <!-- ... -->", () => {
    const article = { "@type": "Article", headline: "Wrapped" };
    const html = `<script type="application/ld+json"><!-- ${JSON.stringify(article)} --!></script>`;
    const { structuredData } = extractHtml(html, "https://example.com/");
    expect(structuredData).toHaveLength(1);
    expect(structuredData[0]?.data).toMatchObject({ headline: "Wrapped" });
  });
});

describe("URL scheme allowlist (parsed, not prefix-matched)", () => {
  const html = `<!doctype html><html><body><article><h1>Title</h1><p>${LONG}</p>
    <a href="javascript:alert(1)">js</a>
    <a href="JAVAscript:alert(2)">js2</a>
    <a href="vbscript:msgbox(1)">vb</a>
    <a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">data</a>
    <a href="file:///etc/passwd">file</a>
    <a href=" javascript:alert(3)">spaced</a>
    <a href="https://example.com/ok">ok</a>
    <a href="/relative">rel</a>
    <img src="javascript:alert(4)" alt="x">
    <div onclick="alert(5)" style="color:red">body</div>
  </article></body></html>`;
  const { fullHtml } = extractHtml(html, "https://example.com/");

  it("drops javascript:, vbscript:, data: and file: URLs", () => {
    expect(fullHtml).not.toMatch(/javascript:/i);
    expect(fullHtml).not.toMatch(/vbscript:/i);
    expect(fullHtml).not.toContain("data:text/html");
    expect(fullHtml).not.toContain("file:///");
    expect(fullHtml).not.toContain("onclick");
  });

  it("keeps http(s) URLs and resolves relative ones against the base", () => {
    expect(fullHtml).toContain('href="https://example.com/ok"');
    expect(fullHtml).toContain('href="https://example.com/relative"');
  });
});
