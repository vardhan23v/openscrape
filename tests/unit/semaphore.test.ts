import { describe, expect, it } from "vitest";
import { Semaphore } from "@openscrape/shared";

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("Semaphore", () => {
  it("grants slots in FIFO order", async () => {
    const semaphore = new Semaphore(1);
    const order: number[] = [];
    const releaseFirst = await semaphore.acquire();
    const second = semaphore.acquire().then((release) => {
      order.push(2);
      return release;
    });
    const third = semaphore.acquire().then((release) => {
      order.push(3);
      return release;
    });
    releaseFirst();
    (await second)();
    expect(order).toEqual([2]);
    (await third)();
    expect(order).toEqual([2, 3]);
  });

  it("rejects a queued waiter promptly when its signal aborts", async () => {
    const semaphore = new Semaphore(1);
    const release = await semaphore.acquire();
    const controller = new AbortController();
    const queued = semaphore.acquire({ signal: controller.signal });
    controller.abort();
    await expect(queued).rejects.toMatchObject({ code: "CANCELLED" });
    // The aborted waiter must not consume the next slot.
    const next = semaphore.acquire();
    release();
    (await next)();
  });

  it("rejects a queued waiter with TIMEOUT after queueTimeoutMs", async () => {
    const semaphore = new Semaphore(1);
    const release = await semaphore.acquire();
    const started = Date.now();
    await expect(semaphore.acquire({ queueTimeoutMs: 60 })).rejects.toMatchObject({
      code: "TIMEOUT",
    });
    expect(Date.now() - started).toBeLessThan(1000);
    release();
    // Slot accounting stays correct after a timed-out waiter.
    (await semaphore.acquire({ queueTimeoutMs: 1000 }))();
  });

  it("rejects immediately on a pre-aborted signal", async () => {
    const semaphore = new Semaphore(1);
    const controller = new AbortController();
    controller.abort();
    await expect(semaphore.acquire({ signal: controller.signal })).rejects.toMatchObject({
      code: "CANCELLED",
    });
  });

  it("ignores double release instead of over-admitting", async () => {
    const semaphore = new Semaphore(1);
    const releaseFirst = await semaphore.acquire();
    let secondGranted = false;
    let thirdGranted = false;
    const second = semaphore.acquire().then((release) => {
      secondGranted = true;
      return release;
    });
    const third = semaphore.acquire().then((release) => {
      thirdGranted = true;
      return release;
    });
    releaseFirst();
    releaseFirst(); // must be a no-op, not a second admission
    await tick(30);
    expect(secondGranted).toBe(true);
    expect(thirdGranted).toBe(false);
    (await second)();
    (await third)();
  });

  it("run() propagates fn errors and frees the slot", async () => {
    const semaphore = new Semaphore(1);
    await expect(
      semaphore.run(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const release = await semaphore.acquire({ queueTimeoutMs: 1000 });
    release();
  });
});
