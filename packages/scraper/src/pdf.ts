import { getDocumentProxy } from "unpdf";
import { OpenScrapeError, sanitizeText } from "@openscrape/shared";

export interface PdfTextResult {
  text: string;
  pages: number;
  extractedPages: number;
  /** 1-based page numbers actually selected for extraction. */
  selectedPages: number[];
  truncated: boolean;
  /** True when little/no text layer exists (likely scanned images; no OCR is performed). */
  scannedLikely: boolean;
  warnings: string[];
  metadata: Record<string, unknown>;
}

export interface PdfTextOptions {
  /** Hard cap on pages visited. Documents with more pages are rejected. */
  maxPages: number;
  /** Hard cap on characters returned. */
  maxChars: number;
  /** Hard cap on parsing time in milliseconds. Defaults to 15000. */
  maxParseMs?: number;
  /**
   * Page selection: "1-3,5,9-11", a 1-based number, or an array of
   * 1-based numbers. Out-of-range pages are clamped with a warning.
   * Selection never widens the maxPages document cap.
   */
  pageRanges?: string | number[];
}

/** Parses "1-3,5,9-11" (or numbers) into sorted unique 1-based pages clamped to [1,total]. */
export function parsePdfPageSelection(
  selection: string | number[] | undefined,
  totalPages: number,
): { pages: number[]; warnings: string[] } {
  const warnings: string[] = [];
  if (selection === undefined || selection === "") {
    return { pages: Array.from({ length: totalPages }, (_, i) => i + 1), warnings };
  }
  const wanted = new Set<number>();
  const items = Array.isArray(selection) ? selection : selection.split(",");
  for (const raw of items) {
    if (typeof raw === "number") {
      if (Number.isInteger(raw) && raw >= 1) wanted.add(raw);
      else warnings.push(`Ignored invalid PDF page "${raw}".`);
      continue;
    }
    const part = raw.trim();
    if (!part) continue;
    const range = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (start < 1) {
        warnings.push(`Ignored invalid PDF page range "${part}": pages are 1-based.`);
        continue;
      }
      if (start > end) {
        warnings.push(`Ignored reversed PDF page range "${part}".`);
        continue;
      }
      if (end - start > 10_000) {
        warnings.push(`PDF page range "${part}" is unreasonably wide; ignored.`);
        continue;
      }
      for (let page = start; page <= end; page += 1) wanted.add(page);
      continue;
    }
    if (/^\d+$/.test(part)) {
      const page = Number(part);
      if (page >= 1) wanted.add(page);
      else warnings.push(`Ignored invalid PDF page "0".`);
      continue;
    }
    warnings.push(`Ignored invalid PDF page selector "${part}".`);
  }
  const sorted = [...wanted].sort((a, b) => a - b);
  const inRange = sorted.filter((page) => page >= 1 && page <= totalPages);
  const dropped = sorted.filter((page) => page > totalPages);
  if (dropped.length > 0) {
    warnings.push(
      `PDF page(s) ${dropped.join(", ")} are beyond the document's ${totalPages} pages and were skipped.`,
    );
  }
  return { pages: inRange, warnings };
}

/**
 * Extracts text from a PDF without rendering it. Page count and output size are
 * bounded so a hostile document cannot exhaust CPU or memory.
 */
export async function extractPdfText(
  buffer: Buffer,
  options: PdfTextOptions,
): Promise<PdfTextResult> {
  if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new OpenScrapeError("UNSUPPORTED_CONTENT", "The response is not a PDF document");
  }

  const warnings: string[] = [];
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | undefined;
  let timedOut = false;
  let timer: NodeJS.Timeout | undefined;
  try {
    // Start the deadline before parsing: a hostile/slow PDF must not be
    // able to block indefinitely inside getDocumentProxy itself.
    const maxParseMs = Math.max(1000, options.maxParseMs ?? 15_000);
    timer = setTimeout(() => {
      timedOut = true;
      const destroy = (pdf as unknown as { destroy?: () => Promise<void> } | undefined)?.destroy;
      if (destroy) void destroy.call(pdf).catch(() => undefined);
    }, maxParseMs);
    timer.unref?.();

    pdf = await getDocumentProxy(new Uint8Array(buffer));
    if (timedOut) {
      throw new OpenScrapeError("TIMEOUT", `PDF parsing exceeded ${maxParseMs}ms`, {
        retryable: true,
      });
    }
    const pages = pdf.numPages;
    if (pages > options.maxPages) {
      throw new OpenScrapeError(
        "TOO_LARGE",
        `PDF has ${pages} pages, which exceeds the ${options.maxPages}-page limit`,
        { details: { pages, maxPages: options.maxPages } },
      );
    }

    const selection = parsePdfPageSelection(options.pageRanges, pages);
    warnings.push(...selection.warnings);
    const selectedPages = selection.pages;

    const parts: string[] = [];
    let chars = 0;
    let extractedPages = 0;
    let truncated = false;
    let pagesWithText = 0;
    for (const pageNumber of selectedPages) {
      const page = await pdf.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        const pageText = content.items
          .map((item) => {
            if (!("str" in item) || typeof item.str !== "string") return "";
            return item.str + ("hasEOL" in item && item.hasEOL ? "\n" : " ");
          })
          .join("");
        const clean = sanitizeText(pageText).trim();
        if (clean) {
          pagesWithText += 1;
          const remaining = options.maxChars - chars;
          if (remaining <= 0) {
            truncated = true;
            warnings.push(
              `PDF text was truncated at ${options.maxChars} characters; the document has more content.`,
            );
            break;
          }
          const chunk = clean.slice(0, remaining);
          parts.push(chunk);
          chars += chunk.length + 2;
          if (chunk.length < clean.length) {
            truncated = true;
            warnings.push(
              `PDF text was truncated at ${options.maxChars} characters; the document has more content.`,
            );
            break;
          }
          extractedPages += 1;
        }
      } finally {
        page.cleanup();
      }
    }

    const scannedLikely =
      selectedPages.length >= 1 && pagesWithText < Math.ceil(selectedPages.length / 2);
    if (scannedLikely) {
      warnings.push(
        "Most selected pages contained little or no extractable text — this PDF is likely scanned images. No OCR is performed.",
      );
    }

    let metadata: Record<string, unknown> = { pages };
    try {
      const info = await pdf.getMetadata();
      const raw = (info.info ?? {}) as Record<string, unknown>;
      metadata = {
        pages,
        ...(typeof raw.Title === "string" && raw.Title.trim() ? { title: raw.Title.trim() } : {}),
        ...(typeof raw.Author === "string" && raw.Author.trim()
          ? { author: raw.Author.trim() }
          : {}),
        ...(typeof raw.Subject === "string" && raw.Subject.trim()
          ? { description: raw.Subject.trim() }
          : {}),
        ...(typeof raw.Keywords === "string" && raw.Keywords.trim()
          ? { keywords: raw.Keywords.split(",").map((item) => item.trim()).filter(Boolean) }
          : {}),
        ...(typeof raw.CreationDate === "string" && raw.CreationDate.trim()
          ? { createdAt: raw.CreationDate.trim() }
          : {}),
      };
    } catch {
      // Metadata is optional.
    }

    const text = parts.join("\n\n").trim();
    if (!text) {
      warnings.push(
        "The PDF contained no extractable text (it may be scanned images; OCR is not performed).",
      );
    }
    return {
      text,
      pages,
      extractedPages,
      selectedPages,
      truncated,
      scannedLikely,
      warnings,
      metadata: { ...metadata, selectedPages, scannedLikely },
    };
  } catch (error) {
    if (timedOut) {
      throw new OpenScrapeError(
        "TIMEOUT",
        `PDF parsing exceeded the ${options.maxParseMs ?? 15_000}ms limit`,
        { cause: error, retryable: false },
      );
    }
    if (error instanceof OpenScrapeError) throw error;
    throw new OpenScrapeError(
      "UNSUPPORTED_CONTENT",
      `Could not parse PDF: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  } finally {
    if (timer) clearTimeout(timer);
    const destroy = (pdf as unknown as { destroy?: () => Promise<void> } | undefined)?.destroy;
    if (destroy) await destroy.call(pdf).catch(() => undefined);
  }
}
