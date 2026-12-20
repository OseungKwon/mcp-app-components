# mcp-app-components

**English** | [한국어](./README.ko.md)

An MCP server and component runtime built on `@modelcontextprotocol/ext-apps` (MCP Apps). It renders interactive developer UIs (dashboards, HTTP/AWS reviewers, PR and SQL viewers) inside GUI MCP hosts, and falls back to a 24-bit terminal TUI overlay or Unicode cards in terminal-only agents.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture.png">
  <img alt="mcp-app-components Architecture" src="./docs/assets/architecture.png" width="100%">
</picture>

## Features

### 1. Declarative UI (`render_ui`)
Render dashboards directly from JSON without building a React app. Supports 8 block types: `chart`, `kv`, `table`, `code`, `diff`, `callout`, `actions`, and `form`.

```json
{
  "title": "checkout-api latency",
  "status": "warn",
  "blocks": [
    { "type": "kv", "items": [{ "key": "p99", "value": "412ms", "tone": "warn" }] },
    { "type": "chart", "title": "Latency (ms)", "series": [{ "label": "p99", "values": [180, 220, 412] }] }
  ]
}
```

### 2. Custom MCP App components (`presenter` / `executor`)
Bundle dedicated React views as `ui://` resources (`@modelcontextprotocol/ext-apps`). Components under `packages/components/*` are discovered dynamically at runtime and hot-reloaded via `fs.watch` + `tools/list_changed`.

| Mode | Lifecycle | Approval gate | Use case |
|---|---|---|---|
| `presenter` | input → UI → `submit_ui_action` | None | Displaying data from another MCP/CLI tool and returning user selections |
| `executor` | `prepare` (dry-run/diff) → approve → `execute` | Required for mutations | Running HTTP/cURL, AWS CLI, or other side-effecting commands |

### 3. Host-aware rendering fallback
Every component implementing `toUiDocument` works across GUI and terminal hosts using the following fallback chain:

1. **GUI host (`io.modelcontextprotocol/ui`)**: Sandboxed MCP Apps iframe with host theme/CSS variable sync.
2. **Terminal PTY overlay (`AGENT_UI_OVERLAY_SOCK`)**: 24-bit TrueColor TUI with Braille charts and keyboard approval.
3. **MCP Elicitation (`elicitInput`)**: Native terminal confirmation form for pending approvals.
4. **Unicode terminal card**: Plain text card fallback when neither UI nor Elicitation is supported.

### 4. Approval gate & security boundaries
- **Single-use `ActionPlan` (`planHash` CAS)**: `approve_action_plan` and `cancel_action_plan` are registered with `visibility: ["app"]`, so the LLM cannot invoke them directly.
- **`SecretVault`**: Stores credentials per session with origin binding, TTL expiration, and automatic masking before data reaches the model or UI logs.
- **`network-guard`**: Classifies loopback, RFC1918 private ranges, and cloud metadata IPs (`ipaddr.js`) and blocks unapproved requests.

## Built-in tools

| Tool | Mode | What it does |
|---|---|---|
| `render_ui` | Declarative | Renders dashboards from 8 block types (`chart`, `kv`, `table`, `code`, `diff`, `callout`, `actions`, `form`) |
| `open_aws_cli_reviewer` | Executor | Previews AWS mutations (diff, rollback command, cost estimate, provenance) before executing |
| `open_curl_viewer` | Executor | Parses, inspects, and runs HTTP/cURL requests; gates mutating and private-network requests |
| `open_pr_reviewer` | Presenter | Interactive PR diff viewer that passes user review actions back to the agent |
| `open_sql_result_viewer` | Presenter | Displays SQL query results as a table and returns selected rows to the agent |
| `get_ui_session_state` | Utility | Reads the latest masked UI session snapshot |

## Setup

```bash
npm install
npm run build
npm test
```

Add the server to your MCP client config (Claude Desktop, Cursor, Antigravity, etc.):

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

To add custom components, see [docs/CUSTOM_COMPONENT_GUIDE.md](./docs/CUSTOM_COMPONENT_GUIDE.md) or use the bundled [mcp-app-component skill](./skills/mcp-app-component/SKILL.md).

## Repository layout

```text
packages/
├── core-runtime/     # MCP server (@modelcontextprotocol/ext-apps), loader, approval store, SecretVault
├── ui-kit/           # React bridge hook (useAgentUiBridge) and shared UI components
├── tui-overlay/      # 24-bit TrueColor PTY overlay and Braille charts
└── components/       # Built-in components and universal-view
scripts/              # create-component, list-components CLIs
skills/               # Agent skill (mcp-app-component)
plugins/              # Host plugin manifests
docs/                 # Guides and architecture diagram assets
```

## License

MIT
