/**
 * inject-seo.mjs
 * Patches every HTML page in apps/web/public with:
 *   - Font preloads (Geist + Instrument Serif)
 *   - Canonical URL
 *   - Open Graph tags
 *   - Twitter Card tags
 *   - Structured data (JSON-LD)
 *
 * Run: node scripts/inject-seo.mjs
 */

import { readFileSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "apps/web/public");
const SITE = "https://openscrape.dev";
const OG_IMAGE = `${SITE}/og-image.svg`;
const TWITTER_HANDLE = "@openscrape";

/** Per-page metadata: path -> { title, description, ogTitle, canonical, ogType, structuredData? } */
const PAGES = {
  "index.html": {
    canonical: `${SITE}/`,
    ogTitle: "OpenScrape — Turn the open web into clean context",
    description: "OpenScrape is open-source, self-hostable web scraping, crawling, mapping and structured extraction infrastructure for AI agents. REST, MCP, CLI, TypeScript and Python SDKs, one engine.",
    ogType: "website",
    structuredData: [
      {
        "@context": "https://schema.org",
        "@type": "Organization",
        name: "OpenScrape",
        url: SITE,
        logo: `${SITE}/favicon.svg`,
        sameAs: ["https://github.com/vardhan23v/openscrape"],
      },
      {
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: "OpenScrape",
        url: SITE,
        description: "Open-source, self-hostable web scraping and AI context infrastructure.",
        potentialAction: {
          "@type": "SearchAction",
          target: { "@type": "EntryPoint", urlTemplate: `${SITE}/docs/getting-started` },
          "query-input": "required name=search_term_string",
        },
      },
      {
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        name: "OpenScrape",
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Linux, macOS, Windows",
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        url: SITE,
        downloadUrl: "https://github.com/vardhan23v/openscrape",
        license: "https://opensource.org/licenses/MIT",
      },
    ],
  },
  "features.html": {
    canonical: `${SITE}/features`,
    ogTitle: "Features — OpenScrape",
    description: "OpenScrape feature coverage: scraping, crawling, mapping, search, extraction, browser actions, change tracking, webhooks and Firecrawl-compatible routes, with honest status.",
    ogType: "website",
  },
  "how-it-works.html": {
    canonical: `${SITE}/how-it-works`,
    ogTitle: "How it works — OpenScrape",
    description: "How OpenScrape processes a request: validation, guarded fetching, optional browser rendering, content cleaning and a typed response envelope.",
    ogType: "website",
  },
  "architecture.html": {
    canonical: `${SITE}/architecture`,
    ogTitle: "Architecture — OpenScrape",
    description: "OpenScrape architecture: shared contracts, transport apps, the core engine, capability packages and optional storage, queue, search and LLM adapters.",
    ogType: "website",
  },
  "playground.html": {
    canonical: `${SITE}/playground`,
    ogTitle: "Playground — OpenScrape",
    description: "OpenScrape playground: build a request preview and see the response envelope shape. Demo mode only; no request is sent.",
    ogType: "website",
  },
  "roadmap.html": {
    canonical: `${SITE}/roadmap`,
    ogTitle: "Roadmap — OpenScrape",
    description: "OpenScrape public roadmap: planned provider registries, schedules, extraction, contract tests and release readiness.",
    ogType: "website",
  },
  "security.html": {
    canonical: `${SITE}/security`,
    ogTitle: "Security — OpenScrape",
    description: "OpenScrape security model: SSRF controls, DNS rebinding defense, redirect revalidation, browser egress isolation, resource limits, auth, robots.txt and prompt-injection handling.",
    ogType: "website",
  },
  "docs/index.html": {
    canonical: `${SITE}/docs/`,
    ogTitle: "Documentation — OpenScrape",
    description: "OpenScrape documentation: getting started, REST API, MCP server, SDKs, self-hosting, deployment and security.",
    ogType: "website",
  },
  "docs/getting-started.html": {
    canonical: `${SITE}/docs/getting-started`,
    ogTitle: "Getting started — OpenScrape Docs",
    description: "Install OpenScrape, configure API keys, run the server and make a first scrape.",
    ogType: "article",
  },
  "docs/api.html": {
    canonical: `${SITE}/docs/api`,
    ogTitle: "REST API — OpenScrape Docs",
    description: "OpenScrape REST API reference: scrape, crawl, map, search, extract, links, browser actions, screenshots, envelopes and error codes.",
    ogType: "article",
  },
  "docs/mcp.html": {
    canonical: `${SITE}/docs/mcp`,
    ogTitle: "MCP server — OpenScrape Docs",
    description: "OpenScrape MCP server guide: twelve tools, stdio and Streamable HTTP transports, Claude Desktop, Claude Code, Cursor, ChatGPT requirements and security notes.",
    ogType: "article",
  },
  "docs/sdks.html": {
    canonical: `${SITE}/docs/sdks`,
    ogTitle: "SDKs & CLI — OpenScrape Docs",
    description: "OpenScrape TypeScript SDK, Python SDK and CLI usage with commands, methods and configuration.",
    ogType: "article",
  },
  "docs/self-hosting.html": {
    canonical: `${SITE}/docs/self-hosting`,
    ogTitle: "Self-hosting — OpenScrape Docs",
    description: "Self-host OpenScrape with Docker Compose or manual Node deployment, including persistence, reverse proxy, scaling and observability.",
    ogType: "article",
  },
  "docs/deployment.html": {
    canonical: `${SITE}/docs/deployment`,
    ogTitle: "Deployment — OpenScrape Docs",
    description: "OpenScrape deployment guide: processes, environment variables, manual Node deployment, reverse proxy, persistence, scaling and observability.",
    ogType: "article",
  },
  "docs/security.html": {
    canonical: `${SITE}/docs/security`,
    ogTitle: "Security — OpenScrape Docs",
    description: "OpenScrape security model: threat model, SSRF controls, DNS rebinding, redirects, browser egress, resource limits, robots.txt, auth, prompt injection and secrets.",
    ogType: "article",
  },
};

// Font preload block — added to every page (index.html already has them; we'll dedupe)
const FONT_PRELOADS = `    <link rel="preload" href="/fonts/geist-latin.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="preload" href="/fonts/instrument-serif-latin.woff2" as="font" type="font/woff2" crossorigin />`;

function buildSeoBlock(meta) {
  const lines = [];

  // Canonical
  lines.push(`    <link rel="canonical" href="${meta.canonical}" />`);

  // Open Graph
  lines.push(`    <meta property="og:type"        content="${meta.ogType}" />`);
  lines.push(`    <meta property="og:title"       content="${meta.ogTitle}" />`);
  lines.push(`    <meta property="og:description" content="${meta.description}" />`);
  lines.push(`    <meta property="og:url"         content="${meta.canonical}" />`);
  lines.push(`    <meta property="og:image"       content="${OG_IMAGE}" />`);
  lines.push(`    <meta property="og:image:width" content="1200" />`);
  lines.push(`    <meta property="og:image:height" content="630" />`);
  lines.push(`    <meta property="og:image:alt"   content="OpenScrape — open-source web scraping infrastructure" />`);
  lines.push(`    <meta property="og:site_name"   content="OpenScrape" />`);

  // Twitter Card
  lines.push(`    <meta name="twitter:card"        content="summary_large_image" />`);
  lines.push(`    <meta name="twitter:site"        content="${TWITTER_HANDLE}" />`);
  lines.push(`    <meta name="twitter:title"       content="${meta.ogTitle}" />`);
  lines.push(`    <meta name="twitter:description" content="${meta.description}" />`);
  lines.push(`    <meta name="twitter:image"       content="${OG_IMAGE}" />`);

  return lines.join("\n");
}

function buildStructuredData(schemas) {
  if (!schemas || schemas.length === 0) return "";
  return schemas
    .map(
      (s) =>
        `    <script type="application/ld+json">\n${JSON.stringify(s, null, 6)
          .split("\n")
          .map((l) => "    " + l)
          .join("\n")}\n    </script>`
    )
    .join("\n");
}

let patchedCount = 0;
let errorCount = 0;

for (const [relPath, meta] of Object.entries(PAGES)) {
  const filePath = join(PUBLIC, relPath);
  let html;
  try {
    html = readFileSync(filePath, "utf8");
  } catch (e) {
    console.error(`SKIP (not found): ${relPath}`);
    errorCount++;
    continue;
  }

  // ── 1. Remove any existing canonical / OG / Twitter / JSON-LD we may have written ──
  html = html
    .replace(/\n?\s*<!-- SEO: canonical \/ OG \/ Twitter \/.*?-->/gs, "")
    .replace(/\n?\s*<link rel="canonical"[^>]*\/>/g, "")
    .replace(/\n?\s*<meta property="og:[^>]*\/>/g, "")
    .replace(/\n?\s*<meta name="twitter:[^>]*\/>/g, "")
    .replace(/\n?\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "");

  // ── 2. Remove existing font preloads (we'll re-inject them in the right spot) ──
  html = html.replace(/\n?\s*<link rel="preload" href="\/fonts\/[^>]*\/>/g, "");

  // ── 3. Inject font preloads right before <link rel="stylesheet" ──
  html = html.replace(
    /(\s*)(<link rel="stylesheet" href="\/design-tokens\.css" \/>)/,
    `\n${FONT_PRELOADS}\n$1$2`
  );

  // ── 4. Inject SEO block right before </head> ──
  const seoBlock = buildSeoBlock(meta);
  const sdBlock = buildStructuredData(meta.structuredData);
  const injection = [
    `    <!-- SEO: canonical / OG / Twitter / structured data -->`,
    seoBlock,
    sdBlock,
  ]
    .filter(Boolean)
    .join("\n");

  html = html.replace(/(\s*)<\/head>/, `\n${injection}\n  </head>`);

  writeFileSync(filePath, html, "utf8");
  console.log(`✓ ${relPath}`);
  patchedCount++;
}

console.log(`\nDone. Patched ${patchedCount} pages, skipped ${errorCount}.`);
