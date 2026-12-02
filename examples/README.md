# Examples

Copy-paste starting points for connecting agents to OpenScrape.

| Example | What it shows |
| --- | --- |
| [`mcp/claude-desktop.json`](mcp/claude-desktop.json) | Claude Desktop stdio config |
| [`mcp/cursor.json`](mcp/cursor.json) | Cursor stdio config |
| [`mcp/vscode.json`](mcp/vscode.json) | VS Code MCP config |
| [`mcp/http-client.sh`](mcp/http-client.sh) | Streamable HTTP initialize + tools/list with curl |
| [`agent/openai-tools.ts`](agent/openai-tools.ts) | OpenAI-compatible function calling loop |
| [`agent/langchain-tool.ts`](agent/langchain-tool.ts) | LangChain `DynamicStructuredTool` wrappers |

## Before you run them

```bash
pnpm install
pnpm build
pnpm playwright:install
```

Start the API and, for HTTP MCP, the MCP server:

```bash
pnpm dev
OPENSCRAPE_MCP_TRANSPORT=http pnpm --filter @openscrape/mcp-server start
```

The stdio configs use absolute paths — replace `/absolute/path/to/openscrape` with your checkout. All examples assume the API is at `http://localhost:3000` unless `OPENSCRAPE_API_URL` says otherwise.

Agent examples import `@openscrape/sdk` from this workspace. If you copy them into another project, install the SDK and any peer dependencies shown at the top of each file.

See [docs/agents.md](../docs/agents.md) for prompt-injection guidance and tool selection.
