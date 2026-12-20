# mcp-app-components

Interactive **MCP Apps** (`@modelcontextprotocol/ext-apps`) UI components & runtime for developer workflows — with **24-bit TrueColor TUI fallback**, **two-phase approval gates**, and **secret isolation**.

## Why mcp-app-components?

The official **MCP Apps** extension (`io.modelcontextprotocol/ui`) lets MCP servers serve interactive UIs (`ui://`) inside sandboxed iframes across AI hosts (Claude Desktop, Cursor, Antigravity, ChatGPT, etc.). However, building production developer tools on top of the raw protocol still leaves three hard problems:

1. **Terminal-only agents get left behind** — CLI coding agents cannot render iframes.
2. **State-changing actions need real guardrails** — LLM arguments must never bypass human approval or leak secrets.
3. **Writing a custom React app for every query is heavy** — simple dashboards shouldn't require a full build cycle.

`mcp-app-components` solves all three in one runtime built directly on `@modelcontextprotocol/ext-apps`:

- **Dual-Surface Rendering**: Renders bundled React views in MCP Apps hosts, and automatically falls back to a **24-bit TrueColor PTY TUI overlay**, **MCP Elicitation**, or **Unicode terminal cards** in terminal hosts via a shared `UiDocument` IR.
- **Two-Phase Approval Gates & Secret Isolation**: `executor` components create an immutable, single-use `ActionPlan` (`planHash` CAS) that can only be approved from UI-only tools (`visibility: ["app"]`) or terminal approval channels — paired with `SecretVault` masking and `network-guard` SSRF checks.
- **Declarative Blocks + Custom React Viewers**: Use `render_ui` (8 block types) for zero-build dashboards, or scaffold dedicated React components (`presenter` / `executor`) with `fs.watch` hot-reload.

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture.png">
  <img alt="mcp-app-components Architecture" src="./docs/assets/architecture.png" width="100%">
</picture>

<sub>Source HTML: [docs/assets/architecture.html](./docs/assets/architecture.html) · Built with [stack-diagram](https://stacks.caru.moe)</sub>

## Built-in Tools & Components

| Tool | Mode | Description |
|---|---|---|
| `render_ui` | Declarative | Instant dashboards using 8 blocks (`chart`, `kv`, `table`, `code`, `diff`, `callout`, `actions`, `form`) |
| `open_aws_cli_reviewer` | Executor | Review AWS mutations with diff, rollback, cost, and provenance before approval |
| `open_curl_viewer` | Executor | Inspect and execute HTTP/cURL requests with approval gates for mutations & private networks |
| `open_pr_reviewer` | Presenter | Interactive PR diff and review viewer with `submit_ui_action` chaining |
| `open_sql_result_viewer` | Presenter | Interactive SQL query result table with row selection back to the agent |
| `get_ui_session_state` | Utility | Fetch latest masked UI session snapshot |

## Quick Start

```bash
npm install
npm run build
npm test
```

List available declarative blocks and custom components:

```bash
npm run list:components
# JSON output for scripts/agents
npm run list:components -- --json
```

Scaffold a new custom component:

```bash
npm run create:component -- my-viewer --title "My Viewer" --mode presenter
```

## MCP Client Configuration

```json
{
  "mcpServers": {
    "mcp-app-components": {
      "command": "node",
      "args": ["/path/to/mcp-app-components/packages/core-runtime/dist/index.js"]
    }
  }
}
```

## Repository Structure

```text
mcp-app-components/
├── packages/
│   ├── core-runtime/     # MCP Apps server (@modelcontextprotocol/ext-apps), approval gate, SecretVault
│   ├── ui-kit/           # Shared React bridge (useAgentUiBridge) & UI primitives
│   ├── tui-overlay/      # 24-bit TrueColor PTY overlay & Braille charts
│   └── components/       # Built-in MCP App components & universal-view
├── scripts/              # create-component, list-components CLIs
├── skills/               # Agent skill (mcp-app-component: discovery, prototyping, scaffolding)
├── plugins/              # Host plugin manifests
└── docs/                 # Architecture diagram, design guide, custom component guide
```

## License

MIT
