import { describe, expect, it } from "vitest";
import { OpenScrapeError, toOpenScrapeError } from "@openscrape/shared";

describe("error serialization", () => {
  it("omits message and details for non-exposed errors", () => {
    const internal = new OpenScrapeError("INTERNAL", "databaseUrl=postgres://secret", {
      expose: false,
      details: { password: "hunter2" },
    });
    const json = internal.toJSON();
    expect(json.error.message).toBe("Internal server error");
    expect(json.error.details).toBeUndefined();
    expect(JSON.stringify(json)).not.toContain("secret");
  });

  it("marks unexpected errors as non-exposed", () => {
    const normalized = toOpenScrapeError(new Error("boom: /etc/passwd"));
    expect(normalized.expose).toBe(false);
    expect(normalized.toJSON().error.message).toBe("Internal server error");
  });

  it("keeps messages and details for deliberate public errors", () => {
    const blocked = new OpenScrapeError("BLOCKED_HOST", "Blocked request to localhost", {
      details: { url: "http://localhost/" },
    });
    const json = blocked.toJSON();
    expect(json.error.message).toContain("Blocked");
    expect(json.error.details).toEqual({ url: "http://localhost/" });
  });
});
