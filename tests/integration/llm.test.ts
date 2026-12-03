import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { afterAll, describe, expect, it } from "vitest";
import { createExtractorService, type LlmOptions } from "@openscrape/extractor";
import { createLogger } from "@openscrape/config";
import { testConfig } from "../helpers/config.js";

const schema = {
  type: "object",
  properties: { title: { type: "string" } },
  required: ["title"],
};

interface FakeProvider {
  server: Server;
  baseUrl: string;
  requests: number;
}

async function startProvider(
  handler: (requestIndex: number, res: import("node:http").ServerResponse) => void,
): Promise<FakeProvider> {
  const state: FakeProvider = { server: createServer(), baseUrl: "", requests: 0 };
  state.server.on("request", (req, res) => {
    req.resume();
    state.requests += 1;
    handler(state.requests, res);
  });
  state.server.listen(0, "127.0.0.1");
  await once(state.server, "listening");
  const address = state.server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  state.baseUrl = `http://127.0.0.1:${port}`;
  return state;
}

function completion(content: string): string {
  return JSON.stringify({ choices: [{ message: { content } }] });
}

const logger = createLogger(testConfig(3000));

function llm(baseUrl: string, overrides: Partial<LlmOptions> = {}): LlmOptions {
  return {
    provider: "openai",
    baseUrl,
    apiKey: "test",
    model: "test-model",
    maxContentChars: 4000,
    timeoutMs: 10_000,
    maxRetries: 2,
    ...overrides,
  };
}

describe("LLM extraction", () => {
  let providers: FakeProvider[] = [];

  afterAll(async () => {
    for (const provider of providers) {
      provider.server.closeAllConnections?.();
      await new Promise<void>((resolve) => provider.server.close(() => resolve()));
    }
    providers = [];
  });

  it("retries transient provider failures with backoff", async () => {
    const provider = await startProvider((index, res) => {
      if (index < 3) {
        res.writeHead(503, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "overloaded" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(completion('{"title":"Retried"}'));
    });
    providers.push(provider);
    const extractor = createExtractorService({ llm: llm(provider.baseUrl), logger });
    const result = await extractor.extract({
      url: "https://example.com/",
      text: "Example page about retries.",
      schema,
      mode: "llm",
    });
    expect(result.method).toBe("llm");
    expect(result.data).toMatchObject({ title: "Retried" });
    expect(provider.requests).toBe(3);
  });

  it("does not retry non-retryable client errors", async () => {
    const provider = await startProvider((_index, res) => {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "bad request" }));
    });
    providers.push(provider);
    const extractor = createExtractorService({ llm: llm(provider.baseUrl), logger });
    await expect(
      extractor.extract({
        url: "https://example.com/",
        text: "Example page.",
        schema,
        mode: "llm",
      }),
    ).rejects.toMatchObject({ code: "LLM_ERROR" });
    expect(provider.requests).toBe(1);
  });

  it("rejects malformed JSON from the provider", async () => {
    const provider = await startProvider((_index, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(completion("this is not json"));
    });
    providers.push(provider);
    const extractor = createExtractorService({ llm: llm(provider.baseUrl), logger });
    await expect(
      extractor.extract({
        url: "https://example.com/",
        text: "Example page.",
        schema,
        mode: "llm",
      }),
    ).rejects.toMatchObject({ code: "LLM_ERROR" });
  });

  it("times out slow providers and surfaces TIMEOUT", async () => {
    const provider = await startProvider((_index, res) => {
      setTimeout(() => {
        if (res.writableEnded) return;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(completion('{"title":"late"}'));
      }, 2000);
    });
    providers.push(provider);
    const extractor = createExtractorService({
      llm: llm(provider.baseUrl, { timeoutMs: 150, maxRetries: 0 }),
      logger,
    });
    await expect(
      extractor.extract({
        url: "https://example.com/",
        text: "Example page.",
        schema,
        mode: "llm",
      }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
  });
});
