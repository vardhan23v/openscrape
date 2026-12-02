import { Semaphore, type Logger } from "@openscrape/shared";

export interface JobRunner {
  readonly name: string;
  enqueue(jobId: string): Promise<void>;
  close(): Promise<void>;
}

export class LocalJobRunner implements JobRunner {
  readonly name = "local";
  private readonly semaphore: Semaphore;

  constructor(
    concurrency: number,
    private readonly handler: (jobId: string) => Promise<void>,
    private readonly logger: Logger,
  ) {
    this.semaphore = new Semaphore(Math.max(1, concurrency));
  }

  async enqueue(jobId: string): Promise<void> {
    void this.semaphore
      .run(() => this.handler(jobId))
      .catch((error) => {
        this.logger.error("Crawl job runner error", {
          jobId,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  }

  async close(): Promise<void> {
    // In-process jobs are tied to the process lifetime.
  }
}

const QUEUE_NAME = "openscrape-crawls";

export class RedisJobRunner implements JobRunner {
  readonly name = "redis";

  private constructor(
    private readonly queue: { close(): Promise<void> },
    private readonly worker: { close(): Promise<void> },
    private readonly connection: { quit(): Promise<unknown> },
  ) {}

  static async create(
    redisUrl: string,
    concurrency: number,
    handler: (jobId: string) => Promise<void>,
    logger: Logger,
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
    ) => { quit(): Promise<unknown>; on(event: string, listener: (...args: unknown[]) => void): void };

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
    worker.on("failed", (job: { id?: string } | undefined, error: Error) => {
      logger.error("Queued crawl job failed", {
        jobId: job?.id,
        error: error.message,
      });
    });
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

  async close(): Promise<void> {
    await this.worker.close().catch(() => undefined);
    await this.queue.close().catch(() => undefined);
    await this.connection.quit().catch(() => undefined);
  }
}
