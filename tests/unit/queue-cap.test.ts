import { describe, expect, it } from "vitest";
import { LocalJobRunner } from "../../packages/core/src/queue.js";
import { createLogger, loadConfig } from "@openscrape/config";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("LocalJobRunner admission control", () => {
  it("rejects enqueue with RATE_LIMITED when the wait queue is full", async () => {
    const gate = deferred();
    const started: string[] = [];
    const config = loadConfig({ OPENSCRAPE_SKIP_DOTENV: "true" });
    const runner = new LocalJobRunner(
      1,
      async (jobId) => {
        started.push(jobId);
        await gate.promise;
      },
      createLogger(config),
      undefined,
      2,
    );
    try {
      await runner.enqueue("job-1"); // takes the only slot
      await runner.enqueue("job-2"); // queueLength 1
      await runner.enqueue("job-3"); // queueLength 2
      await expect(runner.enqueue("job-4")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    } finally {
      gate.resolve();
      await runner.close();
    }
    expect(started).toContain("job-1");
  });

  it("invokes onFailure when the handler throws", async () => {
    const config = loadConfig({ OPENSCRAPE_SKIP_DOTENV: "true" });
    const failures: Array<[string, string]> = [];
    const runner = new LocalJobRunner(
      1,
      async () => {
        throw new Error("boom");
      },
      createLogger(config),
      (jobId, message) => {
        failures.push([jobId, message]);
      },
    );
    await runner.enqueue("job-x");
    await runner.close();
    // allow the failure callback microtask to flush
    await new Promise((r) => setTimeout(r, 10));
    expect(failures).toEqual([["job-x", "boom"]]);
  });
});
