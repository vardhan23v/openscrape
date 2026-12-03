import { getDocumentProxy } from "unpdf";
import { OpenScrapeError, sanitizeText } from "@openscrape/shared";

export interface PdfTextResult {
  text: string;
  pages: number;
  extractedPages: number;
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
    pdf = await getDocumentProxy(new Uint8Array(buffer));
    const pages = pdf.numPages;
    if (pages > options.maxPages) {
      throw new OpenScrapeError(
        "TOO_LARGE",
        `PDF has ${pages} pages, which exceeds the ${options.maxPages}-page limit`,
        { details: { pages, maxPages: options.maxPages } },
      );
    }

    const maxParseMs = Math.max(1000, options.maxParseMs ?? 15_000);
    timer = setTimeout(() => {
      timedOut = true;
      const destroy = (pdf as unknown as { destroy?: () => Promise<void> } | undefined)?.destroy;
      if (destroy) void destroy.call(pdf).catch(() => undefined);
    }, maxParseMs);
    timer.unref?.();

    const parts: string[] = [];
    let chars = 0;
    let extractedPages = 0;
    for (let pageNumber = 1; pageNumber <= pages; pageNumber += 1) {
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
          const remaining = options.maxChars - chars;
          if (remaining <= 0) {
            warnings.push(
              `PDF text was truncated at ${options.maxChars} characters; the document has more content.`,
            );
            break;
          }
          const chunk = clean.slice(0, remaining);
          parts.push(chunk);
          chars += chunk.length + 2;
          if (chunk.length < clean.length) {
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
      warnings.push("The PDF contained no extractable text (it may be scanned images).");
    }
    return { text, pages, extractedPages, warnings, metadata };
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
