import { OpenScrapeError, Semaphore, type Logger } from "@openscrape/shared";

export interface JobRunner {
  readonly name: string;
  enqueue(jobId: string): Promise<void>;
  ping?(): Promise<void>;
  close(): Promise<void>;
}

export class LocalJobRunner implements JobRunner {
  readonly name = "local";
  private readonly semaphore: Semaphore;
  private readonly active = new Set<Promise<void>>();
  private closed = false;

  constructor(
    concurrency: number,
    private readonly handler: (jobId: string) => Promise<void>,
    private readonly logger: Logger,
    // Mirrors the Redis runner: a handler failure before the job is claimed
    // must mark the crawl job failed instead of stranding it "queued".
    private readonly onFailure?: (jobId: string, message: string) => unknown,
    private readonly maxQueued = 100,
  ) {
    this.semaphore = new Semaphore(Math.max(1, concurrency));
  }

  async enqueue(jobId: string): Promise<void> {
    if (this.closed) throw new Error("Job runner is closed");
    // Admission control: without a cap, queued jobs + DB rows grow without
    // bound at the API rate limit (each crawl up to 1000 pages).
    if (this.semaphore.queueLength >= this.maxQueued) {
      throw new OpenScrapeError(
        "RATE_LIMITED",
        `Crawl queue is full (max ${this.maxQueued} waiting jobs); retry later`,
        { retryable: true },
      );
    }
    let promise: Promise<void>;
    promise = this.semaphore
      .run(() => this.handler(jobId))
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error("Crawl job runner error", { jobId, error: message });
        void Promise.resolve()
          .then(() => this.onFailure?.(jobId, message))
          .catch((failureError) => {
            this.logger.error("Could not persist failed crawl job", {
              jobId,
              error:
                failureError instanceof Error ? failureError.message : String(failureError),
            });
          });
      })
      .finally(() => {
        this.active.delete(promise);
      });
    this.active.add(promise);
    void promise;
  }

  async ping(): Promise<void> {
    // The in-process runner has no external dependency to probe.
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.active.size === 0) return;
    // The engine aborts in-flight controllers before closing the runner, so
    // jobs should settle quickly. Do not hang shutdown forever on storage or a
    // provider that ignores cancellation.
    await Promise.race([
      Promise.allSettled(this.active),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 10_000);
        timer.unref?.();
      }),
    ]);
  }
}

const QUEUE_NAME = "openscrape-crawls";

export class RedisJobRunner implements JobRunner {
  readonly name = "redis";

  private constructor(
    private readonly queue: { close(): Promise<void> },
    private readonly worker: { close(): Promise<void> },
    private readonly connection: { quit(): Promise<unknown>; ping(): Promise<unknown> },
  ) {}

  static async create(
    redisUrl: string,
    concurrency: number,
    handler: (jobId: string) => Promise<void>,
    logger: Logger,
    onFailure?: (jobId: string, message: string) => Promise<void> | void,
  ): Promise<RedisJobRunner> {
    let bullmq: typeof import("bullmq");
    let ioredisModule: Record<string, unknown>;
    try {
      bullmq = await import("bullmq");
      ioredisModule = (await import("ioredis")) as unknown as Record<string, unknown>;
    } catch (error) {
      throw new Error(
        "Redis queue requires the bullmq and ioredis packages. Run pnpm install.",
        { cause: error },
      );
    }

    const RedisConstructor = (ioredisModule.default ??
      ioredisModule.Redis ??
      ioredisModule) as new (
      url: string,
      options: Record<string, unknown>,
    ) => { quit(): Promise<unknown>; ping(): Promise<unknown>; on(event: string, listener: (...args: unknown[]) => void): void };

    const connection = new RedisConstructor(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
    connection.on("error", (error: unknown) => {
      logger.error("Redis connection error", {
        error: error instanceof Error ? error.message : String(error),
      });
    });

    const queue = new bullmq.Queue(QUEUE_NAME, { connection: connection as never });
    const worker = new bullmq.Worker(
      QUEUE_NAME,
      async (job: { data: { jobId?: string } }) => {
        const jobId = job.data?.jobId;
        if (!jobId) return;
        await handler(jobId);
      },
      { connection: connection as never, concurrency: Math.max(1, concurrency) },
    );
    worker.on(
      "failed",
      (job: { id?: string; data?: { jobId?: string } } | undefined, error: Error) => {
        const jobId = job?.data?.jobId;
        logger.error("Queued crawl job failed", {
          jobId: jobId ?? job?.id,
          error: error.message,
        });
        if (jobId && onFailure) {
          void Promise.resolve(onFailure(jobId, error.message)).catch((failureError) => {
            logger.error("Could not persist failed crawl job", {
              jobId,
              error:
                failureError instanceof Error ? failureError.message : String(failureError),
            });
          });
        }
      },
    );
    worker.on(
      "stalled",
      (jobId: string) => {
        logger.error("Queued crawl job stalled", { jobId });
        if (onFailure) {
          void Promise.resolve(
            onFailure(jobId, "Crawl worker stalled; the job was abandoned."),
          ).catch(() => undefined);
        }
      },
    );
    worker.on("error", (error: Error) => {
      logger.error("Queue worker error", { error: error.message });
    });

    logger.info("Redis crawl queue started", { concurrency });
    return new RedisJobRunner(
      queue as unknown as { close(): Promise<void> },
      worker as unknown as { close(): Promise<void> },
      connection,
    );
  }

  async enqueue(jobId: string): Promise<void> {
    const queue = this.queue as unknown as {
      add(name: string, data: unknown, options: Record<string, unknown>): Promise<unknown>;
    };
    await queue.add(
      "crawl",
      { jobId },
      {
        jobId,
        attempts: 1,
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );
  }

  async ping(): Promise<void> {
    await this.connection.ping();
  }

  async close(): Promise<void> {
    await this.worker.close().catch(() => undefined);
    await this.queue.close().catch(() => undefined);
    await this.connection.quit().catch(() => undefined);
  }
}
