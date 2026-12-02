import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RedisJobRunner } from "@openscrape/core";
import { createLogger } from "@openscrape/config";
import { testConfig } from "../helpers/config.js";

const redisUrl = process.env.OPENSCRAPE_TEST_REDIS_URL;
const logger = createLogger(testConfig(1));

async function waitFor(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for Redis queue");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe.skipIf(!redisUrl)("Redis / BullMQ queue", () => {
  beforeAll(async () => {
    const IORedis = (await import("ioredis")).default;
    const connection = new IORedis(redisUrl!, { maxRetriesPerRequest: null });
    await connection.flushdb();
    await connection.quit();
  });

  afterAll(async () => {
    const IORedis = (await import("ioredis")).default;
    const connection = new IORedis(redisUrl!, { maxRetriesPerRequest: null });
    await connection.flushdb();
    await connection.quit();
  });

  it("processes enqueued jobs with bounded concurrency", async () => {
    const processed: string[] = [];
    let active = 0;
    let maxActive = 0;
    const runner = await RedisJobRunner.create(redisUrl!, 2, async (jobId) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      processed.push(jobId);
      await new Promise((resolve) => setTimeout(resolve, 100));
      active -= 1;
    }, logger);
    try {
      await Promise.all([
        runner.enqueue("redis_job_1"),
        runner.enqueue("redis_job_2"),
        runner.enqueue("redis_job_3"),
      ]);
      await waitFor(() => processed.length === 3);
      expect(processed.sort()).toEqual(["redis_job_1", "redis_job_2", "redis_job_3"]);
      expect(maxActive).toBeLessThanOrEqual(2);
    } finally {
      await runner.close();
    }
  });

  it("picks up jobs persisted by a previous process", async () => {
    const IORedis = (await import("ioredis")).default;
    const { Queue } = await import("bullmq");
    const connection = new IORedis(redisUrl!, { maxRetriesPerRequest: null });
    const queue = new Queue("openscrape-crawls", { connection: connection as never });
    await queue.add("crawl", { jobId: "redis_persisted" }, { jobId: "redis_persisted" });
    await queue.close();
    await connection.quit();

    const processed: string[] = [];
    const runner = await RedisJobRunner.create(redisUrl!, 1, async (jobId) => {
      processed.push(jobId);
    }, logger);
    try {
      await waitFor(() => processed.includes("redis_persisted"));
      expect(processed).toContain("redis_persisted");
    } finally {
      await runner.close();
    }
  });
});
