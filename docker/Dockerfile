# syntax=docker/dockerfile:1.7

# Playwright's base image already contains Chromium and its system libraries,
# which keeps the runtime image reproducible.
FROM mcr.microsoft.com/playwright:v1.65.2-noble AS build

USER root

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
# The Playwright base image does not ship Corepack (newer Node.js
# distributions no longer bundle it), so install the pinned pnpm version
# directly instead of via Corepack.
RUN npm install -g pnpm@10.34.9 && pnpm --version

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY apps ./apps
COPY packages ./packages
COPY scripts ./scripts

RUN pnpm install --frozen-lockfile
RUN pnpm build

FROM mcr.microsoft.com/playwright:v1.65.2-noble AS runtime

USER root

ENV NODE_ENV=production
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
ENV OPENSCRAPE_HOST=0.0.0.0
ENV OPENSCRAPE_PORT=3000
ENV OPENSCRAPE_DATA_DIR=/data
ENV OPENSCRAPE_SQLITE_PATH=/data/openscrape.db

WORKDIR /app

COPY --from=build /app /app

RUN mkdir -p /data && chown -R pwuser:pwuser /data /app
USER pwuser

EXPOSE 3000 3333

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "const mcp=process.env.OPENSCRAPE_MCP_TRANSPORT==='http';const u=mcp?'http://127.0.0.1:'+(process.env.OPENSCRAPE_MCP_PORT||3333)+'/health':'http://127.0.0.1:'+(process.env.OPENSCRAPE_PORT||3000)+'/v1/health';fetch(u).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "apps/api/dist/index.js"]
