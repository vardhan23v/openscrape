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
  /** Explicitly derive tables/codeBlocks from sourceHtml (opt-in, audit H4). */
  deriveTables?: boolean;
  providerId?: string;
  providerKind?: string;
}

const MAX_TABLES = 50;
const MAX_CODE_BLOCKS = 100;
const MAX_CELL_CHARS = 2_000;

const TABLE_TAGS = new Set(["thead", "tbody", "tfoot"]);

type DomElement = ReturnType<cheerio.CheerioAPI>["0"] extends infer N
  ? Extract<N, { name: string; children: unknown[] }>
  : never;

function directRows(tableEl: DomElement): DomElement[] {
  const rows: DomElement[] = [];
  for (const child of tableEl.children) {
    if (child.type !== "tag") continue;
    const tag = child.name.toLowerCase();
    if (tag === "tr") rows.push(child);
    else if (TABLE_TAGS.has(tag)) {
      for (const row of child.children) {
        if (row.type === "tag" && row.name.toLowerCase() === "tr") rows.push(row);
      }
    }
  }
  return rows;
}

function directCells(rowEl: DomElement): DomElement[] {
  return rowEl.children.filter((child): child is DomElement => {
    if (child.type !== "tag") return false;
    const tag = child.name.toLowerCase();
    return tag === "th" || tag === "td";
  });
}

function languageFromClassAttr(classAttr: string | undefined): string | undefined {
  if (!classAttr) return undefined;
  const match = classAttr.match(/(?:^|\s)(?:language|lang)-([A-Za-z0-9_+-]{1,30})(?:\s|$)/);
  return match?.[1];
}

function cleanLanguageToken(value: string | undefined): string | undefined {
  const token = value?.trim();
  return token && /^[A-Za-z0-9_+-]{1,30}$/.test(token) ? token : undefined;
}

function expandTable($: cheerio.CheerioAPI, tableEl: DomElement): { headers: string[]; rows: string[][] } {
  const rawRows = directRows(tableEl);
  const grid: Array<Array<string | null>> = [];
  let headerRowIndex = -1;

  rawRows.forEach((rowEl, rowIndex) => {
    const cells = directCells(rowEl);
    if (cells.length === 0) return;
    if (headerRowIndex < 0 && cells.some((cell) => cell.name.toLowerCase() === "th")) {
      headerRowIndex = rowIndex;
    }
    const outRow: Array<string | null> = grid[rowIndex] ?? [];
    grid[rowIndex] = outRow;
    let col = 0;
    for (const cellEl of cells) {
      while (outRow[col] !== undefined && outRow[col] !== null) col += 1;
      const clampSpan = (raw: string | undefined) =>
        Math.min(100, Math.max(1, Number.parseInt(raw ?? "1", 10) || 1));
      const colspan = clampSpan($(cellEl).attr("colspan"));
      const rowspan = Math.min(
        clampSpan($(cellEl).attr("rowspan")),
        Math.max(1, rawRows.length - rowIndex),
      );
      const text = $(cellEl).text().replace(/\s+/g, " ").trim().slice(0, MAX_CELL_CHARS);
      for (let r = 0; r < rowspan; r += 1) {
        const target: Array<string | null> = grid[rowIndex + r] ?? (grid[rowIndex + r] = []);
        for (let c = 0; c < colspan; c += 1) {
          while (target.length <= col + c) target.push(null);
          if (target[col + c] === null) target[col + c] = text;
        }
      }
      col += colspan;
    }
  });

  const width = Math.max(0, ...grid.map((row) => row.length));
  const materialize = (row: Array<string | null> | undefined) =>
    Array.from({ length: width }, (_, i) => row?.[i] ?? "");
  const headers = headerRowIndex >= 0 ? materialize(grid[headerRowIndex]) : [];
  const rows = grid
    .map((row, idx) => ({ row, idx }))
    .filter(({ idx }) => idx !== headerRowIndex)
    .map(({ row }) => materialize(row));
  return { headers, rows };
}

function extractTablesAndCode(html: string): { tables: NonNullable<Document["tables"]>; codeBlocks: NonNullable<Document["codeBlocks"]> } {
  const $ = cheerio.load(html, null, false);
  const tables: NonNullable<Document["tables"]> = [];
  $("table").each((_, tableEl) => {
    if (tables.length >= MAX_TABLES) return;
    const expanded = expandTable($, tableEl);
    if (expanded.headers.length > 0 || expanded.rows.length > 0) tables.push(expanded);
  });

  const codeBlocks: NonNullable<Document["codeBlocks"]> = [];
  $("pre").each((_, el) => {
    if (codeBlocks.length >= MAX_CODE_BLOCKS) return;
    const host = $(el);
    const codeEl = host.children("code").first();
    const codeHost = codeEl.length > 0 ? codeEl : host;
    const language =
      cleanLanguageToken(host.attr("data-language")) ??
      cleanLanguageToken(codeEl.attr("data-language")) ??
      languageFromClassAttr(codeEl.attr("class")) ??
      languageFromClassAttr(host.attr("class"));
    codeBlocks.push({
      ...(language ? { language } : {}),
      code: codeHost.text().replace(/\n$/, ""),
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
  // Derivation is opt-in: entities requested, or deriveTables explicitly
  // set. Plain normalization (the orchestrator default) stays cheap.
  const wantsDerived = options.entities !== undefined || options.deriveTables === true;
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
    metadata: result.metadata ?? {},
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
  const derivedHtml = options.html;
  let derived: { tables?: Document["tables"]; codeBlocks?: Document["codeBlocks"] } = {};
  let entities: ExtractedEntity[] | undefined;
  const wantsDerived = options.entities !== undefined || options.deriveTables === true;
  if (wantsDerived && derivedHtml) {
    try {
      const { tables, codeBlocks } = extractTablesAndCode(derivedHtml);
      derived = {
        ...(tables.length > 0 ? { tables } : {}),
        ...(codeBlocks.length > 0 ? { codeBlocks } : {}),
      };
    } catch {
      warnings.push("Table/code derivation failed; structured fields omitted.");
    }
    if (options.entities && options.entities.length > 0) {
      try {
        entities = [];
        for (const kind of options.entities) {
          const { entities: found } = extractEntities(
            {
              html: derivedHtml,
              structuredData: [],
              metadata: {},
              title: page.title,
              cleanText: page.text,
              headings: [],
              baseUrl: page.url,
            },
            kind,
          );
          entities.push(...found);
        }
      } catch {
        warnings.push("Entity extraction failed; entities omitted.");
      }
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
    ...(entities && entities.length > 0 ? { entities } : {}),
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

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ENTITY_KINDS = new Set(["product", "article", "jobPosting"]);
const FIELD_SOURCES = new Set(["json-ld", "microdata", "heuristic"]);
const ENGINES = new Set(["http", "browser"]);
const MAX_DESERIALIZE_ITEMS = 10_000;

function assertPlainDocumentObject(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Invalid serialized Document: ${label} must be an object`);
  }
}

function assertNoDangerousKeys(value: unknown, depth = 0): void {
  if (depth > 12 || !value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    if (value.length > MAX_DESERIALIZE_ITEMS) {
      throw new Error("Invalid serialized Document: array exceeds size bound");
    }
    for (const item of value) assertNoDangerousKeys(item, depth + 1);
    return;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (DANGEROUS_KEYS.has(key)) {
      throw new Error(`Invalid serialized Document: forbidden key "${key}"`);
    }
    assertNoDangerousKeys(child, depth + 1);
  }
}

function assertHttpUrl(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value === "") {
    throw new Error(`Invalid serialized Document: ${label} must be a non-empty string`);
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid serialized Document: ${label} must be an absolute URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Invalid serialized Document: ${label} must use http or https`);
  }
}

function assertStringArray(value: unknown, label: string): asserts value is string[] {
  if (!Array.isArray(value) || value.length > MAX_DESERIALIZE_ITEMS || value.some((item) => typeof item !== "string")) {
    throw new Error(`Invalid serialized Document: ${label} must be an array of strings`);
  }
}

function assertRecordArray(value: unknown, label: string): asserts value is Record<string, unknown>[] {
  if (
    !Array.isArray(value) ||
    value.length > MAX_DESERIALIZE_ITEMS ||
    value.some((item) => !item || typeof item !== "object" || Array.isArray(item))
  ) {
    throw new Error(`Invalid serialized Document: ${label} must be an array of objects`);
  }
}

export function deserializeDocument(json: string): Document {
  const parsed = JSON.parse(json) as Document;
  assertPlainDocumentObject(parsed, "document");
  assertNoDangerousKeys(parsed);
  assertHttpUrl(parsed.url, "url");
  if (parsed.canonicalUrl !== undefined) assertHttpUrl(parsed.canonicalUrl, "canonicalUrl");
  if (parsed.untrusted !== true) {
    throw new Error("Invalid serialized Document: untrusted must be true");
  }
  for (const key of ["links", "images", "headings", "structuredData", "warnings"] as const) {
    if (!Array.isArray(parsed[key])) {
      throw new Error(`Invalid serialized Document: ${key} must be an array`);
    }
  }
  assertRecordArray(parsed.links, "links");
  assertRecordArray(parsed.images, "images");
  assertRecordArray(parsed.headings, "headings");
  assertRecordArray(parsed.structuredData, "structuredData");
  assertStringArray(parsed.warnings, "warnings");
  for (const link of parsed.links as Array<Record<string, unknown>>) {
    assertHttpUrl(link["url"], "links[].url");
    if (link["text"] !== undefined && typeof link["text"] !== "string") {
      throw new Error("Invalid serialized Document: links[].text must be a string");
    }
    if (link["internal"] !== undefined && typeof link["internal"] !== "boolean") {
      throw new Error("Invalid serialized Document: links[].internal must be a boolean");
    }
  }
  for (const image of parsed.images as Array<Record<string, unknown>>) {
    assertHttpUrl(image["url"], "images[].url");
  }
  for (const heading of parsed.headings as Array<{ level?: unknown; text?: unknown }>) {
    if (typeof heading.level !== "number" || !Number.isInteger(heading.level) || heading.level < 1 || heading.level > 6) {
      throw new Error("Invalid serialized Document: headings[].level must be an integer 1-6");
    }
    if (typeof heading.text !== "string") {
      throw new Error("Invalid serialized Document: headings[].text must be a string");
    }
  }
  for (const entry of parsed.structuredData as Array<Record<string, unknown>>) {
    if (typeof entry["type"] !== "string" || !entry["type"]) {
      throw new Error("Invalid serialized Document: structuredData[].type must be a string");
    }
    assertPlainDocumentObject(entry["data"], "structuredData[].data");
  }
  if (!parsed.metadata || typeof parsed.metadata !== "object" || Array.isArray(parsed.metadata)) {
    throw new Error("Invalid serialized Document: metadata must be an object");
  }
  for (const [field, label] of [
    ["title", "title"],
    ["description", "description"],
    ["language", "language"],
    ["text", "text"],
    ["markdown", "markdown"],
    ["html", "html"],
    ["contentType", "contentType"],
    ["error", "error"],
  ] as const) {
    const value = parsed[field as keyof Document];
    if (value !== undefined && typeof value !== "string") {
      throw new Error(`Invalid serialized Document: ${label} must be a string`);
    }
  }
  if (parsed.status !== undefined && (typeof parsed.status !== "number" || !Number.isInteger(parsed.status))) {
    throw new Error("Invalid serialized Document: status must be an integer");
  }
  if (parsed.truncatedAt !== undefined && (typeof parsed.truncatedAt !== "number" || !Number.isFinite(parsed.truncatedAt))) {
    throw new Error("Invalid serialized Document: truncatedAt must be a number");
  }
  if (
    parsed.originalContentLength !== undefined &&
    (typeof parsed.originalContentLength !== "number" || !Number.isFinite(parsed.originalContentLength))
  ) {
    throw new Error("Invalid serialized Document: originalContentLength must be a number");
  }
  if (typeof parsed.fetchedAt !== "string" || Number.isNaN(Date.parse(parsed.fetchedAt))) {
    throw new Error("Invalid serialized Document: fetchedAt must be an ISO timestamp");
  }
  if (typeof parsed.truncated !== "boolean") {
    throw new Error("Invalid serialized Document: truncated must be a boolean");
  }
  assertPlainDocumentObject(parsed.source, "source");
  if (typeof parsed.source.retrievedAt !== "string" || Number.isNaN(Date.parse(parsed.source.retrievedAt))) {
    throw new Error("Invalid serialized Document: source.retrievedAt must be an ISO timestamp");
  }
  const source = parsed.source as unknown as Record<string, unknown>;
  if (source["engine"] !== undefined && !ENGINES.has(String(source["engine"]))) {
    throw new Error("Invalid serialized Document: source.engine is not supported");
  }
  if (source["providerId"] !== undefined && typeof source["providerId"] !== "string") {
    throw new Error("Invalid serialized Document: source.providerId must be a string");
  }
  if (source["providerKind"] !== undefined && typeof source["providerKind"] !== "string") {
    throw new Error("Invalid serialized Document: source.providerKind must be a string");
  }
  if (parsed.entities !== undefined) {
    assertRecordArray(parsed.entities, "entities");
    for (const entity of parsed.entities as Array<Record<string, unknown>>) {
      if (!ENTITY_KINDS.has(String(entity["kind"]))) {
        throw new Error("Invalid serialized Document: entities[].kind is not supported");
      }
      if (typeof entity["sourceType"] !== "string") {
        throw new Error("Invalid serialized Document: entities[].sourceType must be a string");
      }
      assertPlainDocumentObject(entity["fields"], "entities[].fields");
      assertPlainDocumentObject(entity["provenance"], "entities[].provenance");
      for (const sourceName of Object.values(entity["provenance"] as Record<string, unknown>)) {
        if (!FIELD_SOURCES.has(String(sourceName))) {
          throw new Error("Invalid serialized Document: entities[].provenance has an unsupported source");
        }
      }
    }
  }
  if (parsed.tables !== undefined) {
    assertRecordArray(parsed.tables, "tables");
    for (const table of parsed.tables as Array<Record<string, unknown>>) {
      assertStringArray(table["headers"], "tables[].headers");
      if (!Array.isArray(table["rows"]) || table["rows"].length > MAX_DESERIALIZE_ITEMS) {
        throw new Error("Invalid serialized Document: tables[].rows must be an array");
      }
      for (const row of table["rows"] as unknown[]) assertStringArray(row, "tables[].rows[]");
    }
  }
  if (parsed.codeBlocks !== undefined) {
    assertRecordArray(parsed.codeBlocks, "codeBlocks");
    for (const block of parsed.codeBlocks as Array<Record<string, unknown>>) {
      if (typeof block["code"] !== "string") {
        throw new Error("Invalid serialized Document: codeBlocks[].code must be a string");
      }
      if (block["language"] !== undefined && typeof block["language"] !== "string") {
        throw new Error("Invalid serialized Document: codeBlocks[].language must be a string");
      }
    }
  }
  return parsed;
}
