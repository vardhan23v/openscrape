#!/usr/bin/env node
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig } from "@openscrape/config";
import { startServer } from "./server.js";

export { buildServer, startServer } from "./server.js";
export type { ApiServer, ApiServerOptions } from "./server.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const server = await startServer({ config });

  const shutdown = async (signal: string): Promise<void> => {
    server.engine.logger.info("Shutting down", { signal });
    try {
      await server.close();
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  main().catch((error: unknown) => {
    console.error(
      "OpenScrape API failed to start:",
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  });
}
