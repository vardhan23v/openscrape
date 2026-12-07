export type ErrorCode =
  | "INVALID_URL"
  | "BLOCKED_URL"
  | "BLOCKED_HOST"
  | "BLOCKED_PORT"
  | "BLOCKED_PROTOCOL"
  | "DNS_ERROR"
  | "FETCH_ERROR"
  | "HTTP_ERROR"
  | "TIMEOUT"
  | "TOO_LARGE"
  | "UNSUPPORTED_CONTENT"
  | "ROBOTS_DISALLOWED"
  | "RENDER_ERROR"
  | "BROWSER_UNAVAILABLE"
  | "AUTH_REQUIRED"
  | "FORBIDDEN"
  | "RATE_LIMITED"
  | "VALIDATION_ERROR"
  | "EXTRACTION_ERROR"
  | "LLM_ERROR"
  | "SEARCH_ERROR"
  | "CRAWL_NOT_FOUND"
  | "CANCELLED"
  | "NOT_FOUND"
  | "CONFLICT"
  | "NOT_IMPLEMENTED"
  | "INTERNAL";

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  INVALID_URL: 400,
  BLOCKED_URL: 400,
  BLOCKED_HOST: 400,
  BLOCKED_PORT: 400,
  BLOCKED_PROTOCOL: 400,
  DNS_ERROR: 502,
  FETCH_ERROR: 502,
  HTTP_ERROR: 502,
  TIMEOUT: 504,
  TOO_LARGE: 413,
  UNSUPPORTED_CONTENT: 415,
  ROBOTS_DISALLOWED: 403,
  RENDER_ERROR: 502,
  BROWSER_UNAVAILABLE: 503,
  AUTH_REQUIRED: 401,
  FORBIDDEN: 403,
  RATE_LIMITED: 429,
  VALIDATION_ERROR: 400,
  EXTRACTION_ERROR: 422,
  LLM_ERROR: 502,
  SEARCH_ERROR: 502,
  CRAWL_NOT_FOUND: 404,
  CANCELLED: 409,
  NOT_FOUND: 404,
  CONFLICT: 409,
  NOT_IMPLEMENTED: 501,
  INTERNAL: 500,
};

export class OpenScrapeError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details?: unknown;
  readonly retryable: boolean;
  readonly expose: boolean;

  constructor(
    code: ErrorCode,
    message: string,
    options: {
      details?: unknown;
      statusCode?: number;
      retryable?: boolean;
      expose?: boolean;
      cause?: unknown;
    } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "OpenScrapeError";
    this.code = code;
    this.statusCode = options.statusCode ?? STATUS_BY_CODE[code] ?? 500;
    this.details = options.details;
    this.retryable = options.retryable ?? ["TIMEOUT", "FETCH_ERROR", "RATE_LIMITED"].includes(code);
    this.expose = options.expose ?? true;
  }

  toJSON(): {
    success: false;
    error: { code: ErrorCode; message: string; details?: unknown; retryable: boolean };
  } {
    return {
      success: false,
      error: {
        code: this.code,
        message: this.expose ? this.message : "Internal server error",
        ...(this.expose && this.details !== undefined ? { details: this.details } : {}),
        retryable: this.retryable,
      },
    };
  }
}

export function isOpenScrapeError(error: unknown): error is OpenScrapeError {
  return error instanceof OpenScrapeError;
}

export function toOpenScrapeError(error: unknown): OpenScrapeError {
  if (isOpenScrapeError(error)) return error;
  if (error instanceof Error) {
    if (error.name === "AbortError") {
      return new OpenScrapeError("CANCELLED", "Operation was cancelled", { cause: error });
    }
    if (error.name === "TimeoutError") {
      return new OpenScrapeError("TIMEOUT", "Operation timed out", { cause: error });
    }
    return new OpenScrapeError("INTERNAL", error.message, {
      expose: false,
      cause: error,
    });
  }
  return new OpenScrapeError("INTERNAL", "Unknown error", { expose: false, cause: error });
}

export function httpStatusForError(error: unknown): number {
  return toOpenScrapeError(error).statusCode;
}
