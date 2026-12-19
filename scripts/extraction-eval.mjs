#!/usr/bin/env node
/**
 * Extraction-quality evaluation over local HTML fixtures (no network).
 *
 * Run `pnpm build` first, then: node scripts/extraction-eval.mjs
 * Prints per-case checks plus aggregate counts: expected fields found,
 * missing fields, duplicate records, invalid (non-absolute) URLs.
 * Exits non-zero if any check fails. Fixture results only — not a
 * real-world accuracy claim.
 */
import { extractHtml } from "../packages/scraper/dist/index.js";
import { createExtractorService } from "../packages/extractor/dist/index.js";

const BASE = "https://example.com/blog/post";
const extractor = createExtractorService();
const LONG = "Extraction evaluation body text with enough readable content. ".repeat(8);
const page = (head, body) =>
  `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`;
const article = (inner) => `<main><article><h1>Heading</h1><p>${LONG}</p>${inner}</article></main>`;

let passed = 0;
let failed = 0;
const failures = [];
const totals = { duplicateRecords: 0, invalidUrls: 0, missingFields: [] };

function check(caseName, label, ok, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`  ok    ${label}`);
  } else {
    failed += 1;
    failures.push(`${caseName}: ${label}${detail ? ` (${detail})` : ""}`);
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function auditUrls(caseName, extraction) {
  const urls = [
    ...extraction.links.map((l) => l.url),
    ...extraction.images.map((i) => i.url),
    extraction.metadata.canonicalUrl,
    extraction.metadata.ogImage,
    extraction.metadata.favicon,
  ].filter(Boolean);
  for (const url of urls) {
    if (!/^https?:\/\//.test(url)) {
      totals.invalidUrls += 1;
      check(caseName, `URL is absolute http(s): ${url}`, false);
    }
  }
  const fingerprints = extraction.structuredData.map((e) => JSON.stringify(e.data));
  totals.duplicateRecords += fingerprints.length - new Set(fingerprints).size;
  const linkUrls = extraction.links.map((l) => l.url);
  totals.duplicateRecords += linkUrls.length - new Set(linkUrls).size;
}

async function det(html, extraction, properties) {
  const schema = {
    type: "object",
    properties: Object.fromEntries(properties.map((p) => [p, { type: "string" }])),
  };
  return extractor.extract({
    url: BASE,
    html,
    markdown: extraction.cleanMarkdown,
    text: extraction.cleanText,
    title: extraction.title,
    structuredData: extraction.structuredData,
    headings: extraction.headings,
    mode: "deterministic",
    schema,
  });
}

function expectFields(caseName, data, expected) {
  for (const [field, value] of Object.entries(expected)) {
    if (data[field] === undefined) totals.missingFields.push(`${caseName}.${field}`);
    check(caseName, `field ${field} === ${JSON.stringify(value)}`, data[field] === value, `got ${JSON.stringify(data[field])}`);
  }
}

// 1. Multiple JSON-LD blocks (Article + WebSite + BreadcrumbList), OG, nav/footer.
{
  const name = "multi-jsonld-article";
  console.log(`case ${name}`);
  const html = page(
    `<title>Real Title</title><meta name="description" content="Meta description">
     <meta property="og:title" content="OG Title"><meta property="og:image" content="/img/hero.jpg">
     <script type="application/ld+json">{"@type":"Article","headline":"OG Title","description":"LD description","author":{"@type":"Person","name":"Ada Lovelace"},"datePublished":"2026-01-02"}</script>
     <script type="application/ld+json">{"@type":"WebSite","name":"Acme"}</script>
     <script type="application/ld+json">{"@type":"BreadcrumbList","itemListElement":[{"position":1,"name":"Home"}]}</script>`,
    `<nav><h2>NavMarker</h2></nav>${article("")}<footer><p>FooterMarker</p></footer>`,
  );
  const x = extractHtml(html, BASE);
  auditUrls(name, x);
  check(name, "structured types present", ["Article", "WebSite", "BreadcrumbList"].every((t) => x.structuredData.some((s) => s.type === t)), JSON.stringify(x.structuredData.map((s) => s.type)));
  check(name, "og:image absolutized", x.metadata.ogImage === "https://example.com/img/hero.jpg", x.metadata.ogImage);
  check(name, "nav excluded from clean text", !x.cleanText.includes("NavMarker"));
  check(name, "footer excluded from clean text", !x.cleanText.includes("FooterMarker"));
  const out = await det(html, x, ["title", "author", "datePublished", "description"]);
  expectFields(name, out.data, { title: "OG Title", author: "Ada Lovelace", datePublished: "2026-01-02", description: "LD description" });
}

// 2. Malformed, comment-wrapped, and duplicated JSON-LD.
{
  const name = "malformed-jsonld";
  console.log(`case ${name}`);
  const html = page(
    `<title>T2</title>
     <script type="application/ld+json">{broken,,}</script>
     <script type="application/ld+json"><!-- {"@type":"Article","headline":"Comment Wrapped"} --></script>
     <script type="application/ld+json">{"@type":"Article","headline":"Valid Block"}</script>
     <script type="application/ld+json">{"@type":"Article","headline":"Valid Block"}</script>`,
    article(""),
  );
  const x = extractHtml(html, BASE);
  auditUrls(name, x);
  const headlines = x.structuredData.map((s) => s.data.headline);
  check(name, "comment-wrapped JSON-LD parsed", headlines.includes("Comment Wrapped"), JSON.stringify(headlines));
  check(name, "duplicate blocks removed", headlines.filter((h) => h === "Valid Block").length === 1, JSON.stringify(headlines));
  check(name, "malformed block isolated (no throw, valid survives)", x.structuredData.length === 2);
}

// 3. @graph Product with nested Offer.
{
  const name = "product-graph";
  console.log(`case ${name}`);
  const html = page(
    `<title>Widget</title><script type="application/ld+json">{"@graph":[{"@type":"Product","name":"Acme Widget","offers":{"@type":"Offer","price":"49.99","priceCurrency":"USD"}}]}</script>`,
    article(""),
  );
  const x = extractHtml(html, BASE);
  const out = await extractor.extract({
    url: BASE, html, structuredData: x.structuredData, mode: "deterministic",
    schema: { type: "object", properties: { name: { type: "string" }, price: { type: "number" }, priceCurrency: { type: "string" } } },
  });
  expectFields(name, out.data, { name: "Acme Widget", price: 49.99, priceCurrency: "USD" });
}

// 4. Links/images: tracking dedupe, srcset, picture source, missing alt.
{
  const name = "links-images";
  console.log(`case ${name}`);
  const html = page(
    `<title>Links</title>`,
    article(`<p><a href="/blog/post?utm_source=x">Tracked</a> <a href="/blog/post">Clean</a> <a href="//cdn.example.com/a">Proto</a></p>
             <img srcset="/img/srcset.jpg 1x" alt="Srcset"><img src="/img/noalt.jpg">
             <picture><source srcset="/img/pic.jpg"><img src="/img/fallback.jpg" alt="Pic"></picture>`),
  );
  const x = extractHtml(html, BASE);
  auditUrls(name, x);
  check(name, "tracking duplicate collapsed to normalized URL", x.links.filter((l) => l.url === "https://example.com/blog/post").length === 1 && !x.links.some((l) => l.url.includes("utm")), JSON.stringify(x.links.map((l) => l.url)));
  check(name, "protocol-relative link absolutized", x.links.some((l) => l.url === "https://cdn.example.com/a"));
  check(name, "srcset-only image captured", x.images.some((i) => i.url === "https://example.com/img/srcset.jpg" && i.alt === "Srcset"), JSON.stringify(x.images));
  check(name, "picture source captured", x.images.some((i) => i.url === "https://example.com/img/pic.jpg"));
  const noAlt = x.images.find((i) => i.url === "https://example.com/img/noalt.jpg");
  check(name, "missing alt stays absent (not invented)", Boolean(noAlt) && noAlt.alt === undefined);
}

// 5. Tables: Markdown shape, plain-text cell separation, th label values.
{
  const name = "tables";
  console.log(`case ${name}`);
  const html = page(
    `<title>Tables</title>`,
    article(`<table><thead><tr><th>Plan</th><th>Price</th></tr></thead><tbody><tr><td>Free</td><td>0</td></tr><tr><td>Pro</td><td>49</td></tr></tbody></table>
             <table><tr><th>Edition</th><td>Daily</td></tr></table>`),
  );
  const x = extractHtml(html, BASE);
  check(name, "markdown table intact", x.cleanMarkdown.includes("| Plan | Price |") && x.cleanMarkdown.includes("| Pro | 49 |"));
  check(name, "plain text separates cells", x.fullText.includes("Free 0") && !x.fullText.includes("Free0"));
  const out = await det(html, x, ["edition", "plan"]);
  expectFields(name, out.data, { edition: "Daily" });
  check(name, "header-row label invents no value", out.data.plan === undefined, JSON.stringify(out.data));
}

// 6. Unicode and HTML entities.
{
  const name = "unicode-entities";
  console.log(`case ${name}`);
  const html = page(
    `<title>Caf&eacute; &copy; 2026</title>`,
    `<main><article><h1>Caf&eacute;</h1><p>${"Ünïcödé 🚀 &quot;quoted&quot;. ".repeat(10)}</p></article></main>`,
  );
  const x = extractHtml(html, BASE);
  check(name, "entities decoded in title", x.title === "Café © 2026", x.title);
  check(name, "unicode preserved in content", x.cleanText.includes("🚀") && x.cleanText.includes("Ünïcödé"));
  const out = await det(html, x, ["title"]);
  expectFields(name, out.data, { title: "Café © 2026" });
}

// 7. Empty page: nothing invented, no throw.
{
  const name = "empty-page";
  console.log(`case ${name}`);
  const x = extractHtml("", BASE);
  auditUrls(name, x);
  check(name, "no invented title/author", x.metadata.title === undefined && x.metadata.author === undefined, JSON.stringify(x.metadata));
  check(name, "empty clean text", x.cleanText === "");
  const out = await det("", x, ["title"]);
  check(name, "schema title stays missing on empty page", out.data.title === undefined, JSON.stringify(out.data));
}

// 8. Phase 1 typed entities (product/article/job) + table/code fidelity.
{
  const name = "phase1-entities";
  console.log(`case ${name}`);
  const product = page(
    `<title>Widget Pro</title><script type="application/ld+json">${JSON.stringify({
      "@type": "Product", name: "Widget Pro", sku: "W-100", gtin13: "4006381333931",
      brand: { "@type": "Brand", name: "Acme" },
      offers: { price: "49.99", priceCurrency: "USD", availability: "https://schema.org/InStock" },
      aggregateRating: { ratingValue: "4.8", reviewCount: "120" },
    })}</script>`,
    article(""),
  );
  const xp = extractHtml(product, BASE);
  const productOut = await extractor.extract({
    url: BASE, html: product, structuredData: xp.structuredData, mode: "deterministic",
    schema: { type: "object", properties: { name: { type: "string" }, price: { type: "number" } } },
  });
  check(name, "generic path still resolves product fields", productOut.data?.name === "Widget Pro" && productOut.data?.price === 49.99);

  const { extractEntities } = await import("../packages/extractor/dist/index.js");
  const entitiesOf = (html, kind) => {
    const x = extractHtml(html, BASE);
    return extractEntities({ html, structuredData: x.structuredData, metadata: x.metadata, title: x.title, cleanText: x.cleanText, canonicalUrl: x.canonicalUrl, baseUrl: BASE }, kind).entities;
  };
  const pEnt = entitiesOf(product, "product")[0];
  check(name, "typed product fields", pEnt?.fields?.gtin === "4006381333931" && pEnt?.fields?.brand === "Acme" && pEnt?.provenance?.price === "json-ld", JSON.stringify(pEnt?.fields));

  const job = page(
    `<title>Engineer</title><script type="application/ld+json">${JSON.stringify({
      "@type": "JobPosting", title: "Senior Engineer",
      hiringOrganization: { name: "Acme Co" }, employmentType: "FULL_TIME",
      jobLocationType: "TELECOMMUTE",
      baseSalary: { currency: "EUR", value: { minValue: 60000, maxValue: 80000, unitText: "YEAR" } },
    })}</script>`,
    article(""),
  );
  const jEnt = entitiesOf(job, "jobPosting")[0];
  check(name, "typed job fields incl. explicit remote", jEnt?.fields?.remote === true && jEnt?.fields?.salaryMin === 60000 && jEnt?.fields?.hiringOrganization === "Acme Co", JSON.stringify(jEnt?.fields));

  const tableHtml = page(
    `<title>Tables</title>`,
    article(`<table><thead><tr><th colspan="2">Group</th><th rowspan="2">Solo</th></tr><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td></td><td rowspan="2">span</td></tr><tr><td>2</td><td>x</td></tr></tbody></table><pre><code class="language-python">def f( x ):\n    return  x</code></pre>`),
  );
  const xt = extractHtml(tableHtml, BASE);
  check(name, "colspan/rowspan grid", xt.cleanMarkdown.includes("| Group | Group | Solo |") && xt.cleanMarkdown.includes("| 2 | x | span |"), xt.cleanMarkdown.slice(0, 400));
  check(name, "code language fence preserved", xt.cleanMarkdown.includes("```python\ndef f( x ):"), xt.cleanMarkdown.slice(0, 400));
}

console.log(`\nchecks: ${passed} passed, ${failed} failed`);
console.log(`missing fields: ${totals.missingFields.length ? totals.missingFields.join(", ") : "none"}`);
console.log(`duplicate records: ${totals.duplicateRecords}, invalid URLs: ${totals.invalidUrls}`);
if (failed > 0) {
  console.log(`\nFAILURES:\n${failures.map((f) => `  - ${f}`).join("\n")}`);
  process.exit(1);
}
console.log("extraction eval: all checks passed (fixture-local results only)");
