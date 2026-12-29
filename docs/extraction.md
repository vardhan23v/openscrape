# Extraction: formats, schemas, and quality

What OpenScrape extracts deterministically (no LLM), how fields are
resolved, and what to expect on malformed real-world markup. Everything
below is covered by local-fixture tests — no external sites involved.

## Pipeline

`extractHtml` (packages/scraper) turns a page into one `HtmlExtraction`:
metadata, headings, links, images, structured-data entries, and
full/clean HTML → text → Markdown. The deterministic extractor
(packages/extractor) then resolves a caller's JSON Schema against, in
order:

1. **JSON-LD** (`application/ld+json` blocks, flattened — see below)
2. **Document heuristics** (meta tags, `itemprop`, `dt/th` label cells,
   `data-field`/`aria-label` attributes, class/id matches, headings)

REST (`POST /v1/extract`), the MCP `extract_structured` tool, and the SDKs
all sit on this same code. JS-rendered pages: MCP fetches raw HTML first
and falls back to Chromium for empty app shells, then extracts from the
rendered HTML; REST `render: "auto"` does the same.

## Supported source markup

| Source | Extracted as |
| --- | --- |
| JSON-LD (`@type`, nested objects, arrays, `@graph`) | flattened field map for schema resolution; raw entries in `structuredData` |
| Open Graph / Twitter Card / `meta[name]` | page metadata (below) |
| Schema.org microdata (`itemprop`) | heuristic schema fields; `article:published_time` etc. for `publishedAt` |
| `<title>`, headings `h1–h6` | `metadata.title` (OG title wins), `title` schema field, `headings[]` with levels |
| Tables | GFM Markdown tables in content; `th` label → same-row `td` value in schema extraction |
| Links | absolute, normalized (tracking params stripped), de-duplicated; `text`, `rel`, `internal` flag |
| Images | absolute `src` (incl. `srcset`-only and `<picture><source>`), `alt` only when present in markup |

## Metadata schema (`metadata` on scrape results; MCP `extract_metadata`)

`title` (og:title → `<title>` → Readability title), `description`
(meta description → og:description → twitter:description), `canonicalUrl`,
`language` (`<html lang>`), `author`, `publishedAt`, `siteName`, `favicon`,
`ogImage`, `keywords[]`, `robots`, plus GUI extras when present
(`ogTitle`, `excerpt`). Relative URLs (canonical, favicon, og:image) are
resolved against the final page URL. Optional fields are **omitted** when
absent — never empty strings, never invented.

MCP `extract_metadata` returns the same fields plus raw `openGraph` /
`twitterCard` maps (with `openGraph.image` absolutized the same way),
`modifiedAt`, provenance (`url`, `finalUrl`, `status`, `retrievedAt`),
and `untrusted: true`.

## Structured extraction output

With a schema (`extract_structured` / `POST /v1/extract`):

```json
{ "success": true, "data": { "title": "...", "author": "..." },
  "method": "json-ld | heuristic | hybrid", "warnings": [], "untrusted": true }
```

`method` reports where the fields came from. `confidence` (0–1) is the
deterministic share of expected fields (schema required/properties, else
top-level data keys) present with a non-empty value — a coverage indicator,
not measured accuracy. Missing required fields are
named in `warnings` and (MCP) fail with `CONTENT_EXTRACTION_FAILED`
instead of fabricated values. Values are coerced to the declared schema
types (numbers parsed from strings like `"49.99 USD"`, arrays split or
wrapped, nested objects recursed).

### Typed entities (Phase 1)

MCP `extract_structured` accepts `entity: "product" | "article" |
"job_posting"` (mutually exclusive with `schema`/`prompt`) and returns
typed `entities[]`, each with `kind`, `sourceType`, `fields`, and
per-field `provenance` (`json-ld` → `microdata` → `heuristic`, in that
priority; a heuristic fill is only used when neither structured source
has the field, and is recorded as such). Fields absent from the source
are omitted and counted — never invented. REST `POST /v1/extract`
accepts the same `entity` field (mutually exclusive with `schema`/
`prompt` and `mode: "llm"`) and returns the entities as
`results[].data`, echoing the kind in the top-level `entity` field.

- **Product**: name, description, brand, sku, mpn, gtin (gtin8/12/13/14/isbn coalesced), images, price, priceCurrency, availability, aggregateRating (`ratingValue`/`reviewCount`), explicit `variants` (from `hasVariant` only). Identical products are de-duplicated (by sku/gtin/name+price).
- **Article** (Article/NewsArticle/BlogPosting/…): headline, author, publisher, datePublished/dateModified, description, canonicalUrl, images, plus heuristic `content` (clean text, capped).
- **JobPosting**: title, hiringOrganization, employmentType, jobLocation (composed locality/region/country), `remote: true` **only** when the source states it (TELECOMMUTE/applicant requirements/flag), baseSalary → `salaryMin`/`salaryMax`/`salaryCurrency`/`salaryUnit`, datePosted, validThrough, skills, qualifications/responsibilities/experience text when present. Remote eligibility, salary, and requirements are never guessed.

Microdata (`itemprop`) fills product/article/job fields when its scope
exists on the page; without any itemscope/itemprop the microdata step
is skipped entirely. The same entity helpers are exported from
`@openscrape/extractor` (`extractEntities`) for REST/SDK consumers.

Without a schema, generic page data is returned (`url`, `title`,
`description`, `headings`, `content`, `structuredData`, `metadata`).
Field provenance to prefer: specify exact schema property names that
match source keys (`headline`, `datePublished`) — see Limitations on
generic flattened keys.

## Malformed markup handling

- **Malformed JSON-LD block:** that block is skipped; other blocks still
  parse. Comment-wrapped blocks (`<!-- {...} -->`) are unwrapped and
  parsed. Identical duplicate blocks are de-duplicated.
- **Missing metadata:** fields are omitted, never synthesized from other
  fields (except the documented fallbacks: JSON-LD `author`/`datePublished`
  fill `author`/`publishedAt` when meta tags are absent).
- **Missing image `alt`:** the `alt` key is omitted (not `""`).
- **Empty page:** empty text/markdown, empty metadata, no throw at the
  extraction layer; empty scrape content is an explicit error at the
  MCP layer (`CONTENT_EXTRACTION_FAILED` / no readable content).
- **Entities/Unicode:** decoded by the HTML parser; emoji and accented
  text are preserved, control characters stripped.
- **Nav/header/footer/aside and boilerplate classes** are excluded from
  clean content (Readability main-content, DOM fallback with the same
  boilerplate removal). They remain in `full*` outputs.

## Examples

MCP (`extract_structured`):

```json
{ "url": "https://example.com/article",
  "schema": { "type": "object",
    "properties": { "title": {"type":"string"}, "author": {"type":"string"},
                    "datePublished": {"type":"string"} },
    "required": ["title", "author"] } }
```

REST:

```bash
curl -s localhost:3000/v1/extract -H 'content-type: application/json' \
  -d '{"url":"https://example.com/article","mode":"deterministic","schema":{"type":"object","properties":{"title":{"type":"string"}}}}'
curl -s localhost:3000/v1/metadata -H 'content-type: application/json' \
  -d '{"url":"https://example.com/article"}'
```

## Quality evaluation (reproducible)

```bash
pnpm build
pnpm eval:extraction        # scripts/extraction-eval.mjs — 7 fixture cases, 29 checks
pnpm exec vitest run tests/integration/extraction-quality.test.ts
```

Latest run (2026-12-20, Phase 1): **34/34 checks passed,
0 missing expected fields, 0 duplicate records, 0 invalid URLs** across
the eval corpus (multi-block JSON-LD, malformed/comment-wrapped/duplicate
JSON-LD, `@graph` Product with nested Offer, tracking-param links,
srcset/picture images, tables, Unicode/entities, empty page).

These are fixture-based correctness results, not real-world accuracy
rates. Before these fixes the same probe found: schema `title` never
matched `<title>`/og:title; a `<th>` header label returned the *next
header's* text as its value; emitted link URLs kept `utm_*` params that
de-duplication had discarded; srcset-only and `<picture><source>` images
were missed; identical JSON-LD blocks were duplicated; comment-wrapped
JSON-LD was dropped; table cells fused in plain text (`Free0`); empty
pages reported `title: ""`.

## Limitations

- **Flattened JSON-LD is first-wins across all blocks.** Generic keys are
  ambiguous in merged maps: with Article + WebSite blocks, a schema field
  named `name` resolves to the first nested `name` encountered (e.g. the
  author Person's name, not the WebSite name). Prefer specific keys
  (`headline`, `author`, `publisher`) or read `structuredData` directly
  for per-entity data. Nesting beyond depth 4 is not flattened.
- **Typed entities prefer JSON-LD kinds.** A page with a JobPosting but
  no Product returns `No JSON-LD product found` for entity=product
  (microdata/heuristic fill may still produce a partial entity);
  variant sets are only reported when explicitly declared.
- **PDF**: page selection (`pdfPages` on scrape) clamps out-of-range
  pages with warnings; documents over the configured page cap are
  rejected before selection. Scanned PDFs set `scannedLikely` —
  no OCR is performed, and little-text pages are reported, not filled.
- **Clean plain text** comes from Readability's `textContent`, which can
  join adjacent blocks/cells without separators (e.g. heading glued to
  the next paragraph). Markdown output preserves structure; `fullText`
  separates table cells.
- **Fragment-only links** (`#section`) are dropped by design.
- **No OCR or canvas reading:** text rendered only into `<canvas>` or
  images is not extracted.
- **Heuristic schema fields** depend on label text matching the property
  name (dt/th/data-field/class/id); unconventional markup returns an
  explicit missing-field warning rather than a guess.
