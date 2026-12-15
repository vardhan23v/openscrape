# syntax=docker/dockerfile:1.7

# Root Dockerfile for MCP registries (e.g. Glama) that build the repo and
# run the MCP server over stdio for introspection (initialize/tools-list).
# The full REST API image lives in docker/Dockerfile.

FROM mcr.microsoft.com/playwright:v1.65.2-noble AS build

USER root

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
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

WORKDIR /app

COPY --from=build /app /app

RUN chown -R pwuser:pwuser /app
USER pwuser

# Default: MCP server over stdio (transport env unset).
# For remote Streamable HTTP instead:
#   docker run -e OPENSCRAPE_MCP_TRANSPORT=http -e OPENSCRAPE_API_KEYS=… -p 127.0.0.1:3333:3333 …
EXPOSE 3333
CMD ["node", "apps/mcp-server/dist/index.js"]
