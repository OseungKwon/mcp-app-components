# mcp-app-components

Interactive **MCP Apps** UI components & runtime for developer workflows — with **24-bit TrueColor TUI overlay fallback**, **two-phase approval gates**, and **secret isolation**.

Built on `@modelcontextprotocol/ext-apps`, it works across GUI MCP hosts (Claude Desktop, Antigravity, Cursor, ChatGPT, etc.) and terminal CLI agents.

## Key Features

- **Dual-Surface Rendering (GUI + Terminal)**
  - Renders bundled React UIs inside MCP Apps sandboxed iframes when the host supports `io.modelcontextprotocol/ui`.
  - Automatically falls back to a **24-bit TrueColor PTY TUI overlay** (`tui-overlay`), **MCP Elicitation**, or **Unicode terminal cards** when running in terminal-only hosts.
- **Declarative Blocks + Custom Components**
  - Use `render_ui` for instant dashboards (`chart`, `kv`, `table`, `code`, `diff`, `callout`, `actions`, `form`) without building a custom app.
  - Scaffold dedicated React components (`presenter` or `executor` mode) with hot-reload (`fs.watch` + `tools/list_changed`).
- **Two-Phase Approval Gates & Secret Isolation**
  - State-changing operations (`executor` mode) generate an immutable, single-use `ActionPlan` (`planHash` CAS) that can only be approved from the UI (`visibility: ["app"]`) or terminal approval channel — never bypassed by LLM arguments.
  - Built-in `SecretVault` origin binding/masking and `network-guard` SSRF/private-network checks.

## Built-in Tools & Components

| Tool | Type | Description |
|---|---|---|
| `render_ui` | Declarative | Instant dashboards using 8 block types (`chart`, `kv`, `table`, `code`, `diff`, `callout`, `actions`, `form`) |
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

Inspect available blocks and components:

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
│   ├── core-runtime/     # MCP server, dynamic component loader, approval gate, SecretVault
│   ├── ui-kit/           # Shared React bridge (useAgentUiBridge) & UI primitives
│   ├── tui-overlay/      # 24-bit TrueColor PTY overlay & Braille charts
│   └── components/       # Built-in MCP App components & universal-view
├── scripts/              # create-component, list-components CLIs
├── skills/               # Agent skills (component discovery, prototype comparison, scaffolding)
├── plugins/              # Host plugin manifests
└── docs/                 # Design guide, custom component guide, skill integration
```

## License

MIT
