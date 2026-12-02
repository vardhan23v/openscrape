import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

const alias = {
  "@openscrape/shared": resolve("packages/shared/src/index.ts"),
  "@openscrape/config": resolve("packages/config/src/index.ts"),
  "@openscrape/scraper": resolve("packages/scraper/src/index.ts"),
  "@openscrape/browser": resolve("packages/browser/src/index.ts"),
  "@openscrape/extractor": resolve("packages/extractor/src/index.ts"),
  "@openscrape/crawler": resolve("packages/crawler/src/index.ts"),
  "@openscrape/storage": resolve("packages/storage/src/index.ts"),
  "@openscrape/core": resolve("packages/core/src/index.ts"),
  "@openscrape/sdk": resolve("packages/sdk-typescript/src/index.ts"),
  "@openscrape/api": resolve("apps/api/src/index.ts"),
  "@openscrape/mcp-server": resolve("apps/mcp-server/src/index.ts"),
};

export default defineConfig({
  resolve: { alias },
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    pool: "forks",
    fileParallelism: false,
    reporters: ["default"],
  },
});
