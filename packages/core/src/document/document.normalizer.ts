import * as cheerio from "cheerio";
import type { CrawlPage, ExtractedEntity, ScrapeResult } from "@openscrape/shared";
import { extractEntities } from "@openscrape/extractor";
import type { Document } from "./document.types.js";

/**
 * Provider-output -> Document adapters.
 *
 * Normalization only *projects* and *validates* what providers already
 * produced; it never invents values and never re-fetches. Legacy
 * ScrapeResult/CrawlPage shapes pass through unchanged (see
 * `toScrapeResult`), so every existing consumer keeps its format.
 */

export interface NormalizeOptions {
  /** Include raw HTML in the Document (default false — avoids duplicating large strings). */
  includeHtml?: boolean;
  /** Extract typed entities (product/article/jobPosting) from structured data + HTML. */
  entities?: Array<"product" | "article" | "jobPosting">;
  /** html source for entity/table/code extraction when the result has no html field. */
  sourceHtml?: string;
  providerId?: string;
  providerKind?: string;
}

const MAX_TABLES = 50;
const MAX_CODE_BLOCKS = 100;
const MAX_CELL_CHARS = 2_000;

function extractTablesAndCode(html: string): { tables: NonNullable<Document["tables"]>; codeBlocks: NonNullable<Document["codeBlocks"]> } {
  const $ = cheerio.load(html, null, false);
  const tables: NonNullable<Document["tables"]> = [];
  $("table").each((_, tableEl) => {
    if (tables.length >= MAX_TABLES) return;
    const rows: string[][] = [];
    let headerRow: string[] | null = null;
    $(tableEl)
      .find("tr")
      .each((_, rowEl) => {
        const cells: string[] = [];
        $(rowEl)
          .find("th,td")
          .each((__, cellEl) => {
            const text = $(cellEl).text().replace(/\s+/g, " ").trim().slice(0, MAX_CELL_CHARS);
            cells.push(text);
          });
        if (cells.length === 0) return;
        if (headerRow === null && $(rowEl).find("th").length > 0) headerRow = cells;
        else rows.push(cells);
      });
    tables.push({ headers: headerRow ?? [], rows });
  });

  const codeBlocks: NonNullable<Document["codeBlocks"]> = [];
  $("pre code, pre").each((_, el) => {
    if (codeBlocks.length >= MAX_CODE_BLOCKS) return;
    const host = $(el);
    const language =
      host.attr("data-language") ??
      (host.is("code") ? undefined : host.find("code").first().attr("data-language")) ??
      undefined;
    codeBlocks.push({
      ...(language ? { language } : {}),
      code: host.text().replace(/\n$/, ""),
    });
  });
  return { tables, codeBlocks };
}

function entitiesFor(
  html: string,
  result: ScrapeResult,
  kinds: NonNullable<NormalizeOptions["entities"]>,
): ExtractedEntity[] {
  const out: ExtractedEntity[] = [];
  for (const kind of kinds) {
    const { entities } = extractEntities(
      {
        html,
        structuredData: result.structuredData ?? [],
        metadata: result.metadata as Record<string, unknown>,
        title: result.title,
        cleanText: result.text,
        headings: result.headings,
        canonicalUrl: result.canonicalUrl,
        baseUrl: result.finalUrl,
      },
      kind,
    );
    out.push(...entities);
  }
  return out;
}

export function normalizeScrapeResult(result: ScrapeResult, options: NormalizeOptions = {}): Document {
  const warnings: string[] = [];
  const sourceHtml = options.sourceHtml ?? result.html;
  let derived: { tables?: Document["tables"]; codeBlocks?: Document["codeBlocks"] } = {};
  let entities: ExtractedEntity[] | undefined;
  const wantsDerived = options.entities !== undefined || sourceHtml !== undefined;
  if (wantsDerived && sourceHtml) {
    try {
      const { tables, codeBlocks } = extractTablesAndCode(sourceHtml);
      derived = {
        ...(tables.length > 0 ? { tables } : {}),
        ...(codeBlocks.length > 0 ? { codeBlocks } : {}),
      };
    } catch {
      warnings.push("Table/code derivation failed; structured fields omitted.");
    }
    if (options.entities && options.entities.length > 0) {
      try {
        entities = entitiesFor(sourceHtml, result, options.entities);
      } catch {
        warnings.push("Entity extraction failed; entities omitted.");
      }
    }
  }

  return {
    url: result.url,
    ...(result.canonicalUrl ? { canonicalUrl: result.canonicalUrl } : {}),
    ...(result.title ? { title: result.title } : {}),
    ...(result.description ? { description: result.description } : {}),
    ...(result.language ? { language: result.language } : {}),
    ...(result.text !== undefined ? { text: result.text } : {}),
    ...(result.markdown !== undefined ? { markdown: result.markdown } : {}),
    ...(options.includeHtml && result.html !== undefined ? { html: result.html } : {}),
    metadata: result.metadata,
    links: result.links ?? [],
    images: result.images ?? [],
    headings: result.headings ?? [],
    structuredData: result.structuredData ?? [],
    ...(entities && entities.length > 0 ? { entities } : {}),
    ...(derived.tables ? { tables: derived.tables } : {}),
    ...(derived.codeBlocks ? { codeBlocks: derived.codeBlocks } : {}),
    ...(result.statusCode !== undefined ? { status: result.statusCode } : {}),
    ...(result.contentType ? { contentType: result.contentType } : {}),
    fetchedAt: new Date().toISOString(),
    source: {
      ...(options.providerId ? { providerId: options.providerId } : {}),
      ...(options.providerKind ? { providerKind: options.providerKind } : {}),
      engine: result.engine,
      retrievedAt: new Date().toISOString(),
    },
    warnings: [...warnings, ...((result as { warnings?: string[] }).warnings ?? [])],
    truncated: result.truncated,
    ...(result.truncatedAt !== undefined ? { truncatedAt: result.truncatedAt } : {}),
    ...(result.originalContentLength !== undefined
      ? { originalContentLength: result.originalContentLength }
      : {}),
    untrusted: true,
  };
}

export function normalizeCrawlPage(
  page: CrawlPage,
  options: NormalizeOptions & { html?: string } = {},
): Document {
  const warnings: string[] = [];
  const derivedHtml = options.html ?? page.markdown;
  let derived: { tables?: Document["tables"]; codeBlocks?: Document["codeBlocks"] } = {};
  if (derivedHtml) {
    // derivedHtml may be Markdown (no tags) — table/code derivation is a no-op then.
    try {
      const { tables, codeBlocks } = extractTablesAndCode(derivedHtml);
      derived = {
        ...(tables.length > 0 ? { tables } : {}),
        ...(codeBlocks.length > 0 ? { codeBlocks } : {}),
      };
    } catch {
      warnings.push("Table/code derivation failed; structured fields omitted.");
    }
  }
  return {
    url: page.url,
    ...(page.title ? { title: page.title } : {}),
    ...(page.text !== undefined ? { text: page.text } : {}),
    ...(page.markdown !== undefined ? { markdown: page.markdown } : {}),
    metadata: {},
    links: page.links ?? [],
    images: [],
    headings: [],
    structuredData: [],
    ...(derived.tables ? { tables: derived.tables } : {}),
    ...(derived.codeBlocks ? { codeBlocks: derived.codeBlocks } : {}),
    ...(page.statusCode !== undefined ? { status: page.statusCode } : {}),
    fetchedAt: new Date().toISOString(),
    source: {
      ...(options.providerId ? { providerId: options.providerId } : {}),
      ...(options.providerKind ? { providerKind: options.providerKind } : {}),
      ...(page.engine ? { engine: page.engine } : {}),
      retrievedAt: new Date().toISOString(),
    },
    warnings,
    ...(page.error ? { error: page.error } : {}),
    truncated: false,
    untrusted: true,
  };
}

/** Legacy shape — the exact ScrapeResult the provider produced. */
export function toScrapeResult(result: ScrapeResult): ScrapeResult {
  return result;
}

export function serializeDocument(doc: Document): string {
  return JSON.stringify(doc);
}

export function deserializeDocument(json: string): Document {
  const parsed = JSON.parse(json) as Document;
  if (!parsed || typeof parsed !== "object" || typeof parsed.url !== "string") {
    throw new Error("Invalid serialized Document: missing url");
  }
  return parsed;
}
