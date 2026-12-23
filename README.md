# mcp-app-components

**English** | [한국어](./README.ko.md)

An MCP server and component runtime built on `@modelcontextprotocol/ext-apps` (MCP Apps). It renders interactive developer UIs (dashboards, HTTP/AWS reviewers, PR and SQL viewers) inside GUI MCP hosts, and falls back to a 24-bit terminal TUI overlay or Unicode cards in terminal-only agents.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture.png">
  <img alt="mcp-app-components Architecture" src="./docs/assets/architecture.png" width="100%">
</picture>

## Screenshots

A real incident response flow inside the chat — zero custom React code for the dashboard, gated one-time approval for the fix:

**1. Investigate alerts with declarative UI (`view`)** — Datadog CPU > 80% alert compared against yesterday and last week.

<img alt="Datadog CPU alert dashboard rendered by view" src="./docs/assets/demo-datadog-alert.png" width="100%">

**2. Review risky commands before running (`command_review`)** — AI explanation, server check, diff preview, impact, and rollback command before approving.

<img alt="Command Reviewer approval card" src="./docs/assets/demo-command-review.png" width="100%">

**3. Approve once and sync results back to chat** — Execution output attaches directly to the next turn.

<img alt="Command Reviewer execution result synced back to chat" src="./docs/assets/demo-command-result.png" width="100%">

## Features

### 1. Declarative UI (`view`)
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
3. **MCP Elicitation (`elicitInput`)**: Native terminal confirmation for pending approvals. No form fields: Accept approves, Decline or cancel stops.
4. **Unicode terminal card**: Plain text card fallback when neither UI nor Elicitation is supported. Also placed in `structuredContent.terminalCard`, because some hosts pass only structured content to the model.

### 4. Approval gate & security boundaries
- **Single-use `ActionPlan` (`planHash` CAS)**: `approve_action_plan` and `cancel_action_plan` are registered with `visibility: ["app"]`. `planHash` is an HMAC signed with a per-process secret, so the model cannot recompute it, and on hosts without the UI extension (terminal hosts that ignore `visibility`) the server rejects `approve_action_plan` outright. In terminals, approval happens only through the TUI overlay or an Elicitation prompt.
- **Approvers see what will run**: secret masking exists for the model and logs, so values containing command substitution (`$( )`, backticks) are never masked; they are shown verbatim and the risk is raised to critical.
- **`SecretVault`**: Stores credentials per session with origin binding, TTL expiration, and automatic masking before data reaches the model or UI logs.
- **`network-guard` (helper)**: Provides `safeFetch`, which classifies loopback, RFC1918 private ranges, and cloud metadata IPs (`ipaddr.js`). It is a helper for custom components that call HTTP directly; the built-in components do not use it.

## Tools & optional presets

By default, only the generic core tools (`view`, `settings`, `ui_state`) are exposed to keep tool schemas minimal. Domain components are **opt-in presets** you enable from Settings, via `--with`/`--all`, or with `npm run add:component`.

| Tool | Mode | Default | What it does |
|---|---|---|---|
| `view` | Declarative | **Enabled** | Renders charts, tables, cards, code, diffs, and forms from 8 block types (`chart`, `kv`, `table`, `code`, `diff`, `callout`, `actions`, `form`) |
| `settings` | Manager | **Enabled** | Browses components, previews GUI/terminal output, toggles presets, requests edits, and deletes custom components |
| `ui_state` | Utility | **Enabled** | Reads the latest masked UI session snapshot |
| `command_review` | Executor | Opt-in (`command-reviewer`) | Analyzes risk, side effects, diff, and rollback for any CLI/shell command (`git`, `kubectl`, `docker`, `terraform`, `aws`, `rm`, etc.) before 1-time approved execution |

### Example prompts

| Prompt in your agent app | Tool triggered | What happens |
|---|---|---|
| *"Review `kubectl rollout restart deployment/api -n production` before running"* | `command_review` | Analyzes risk level, masks secrets, infers rollback, shows diff, and gates 1-time execution |
| *"Open settings to preview and toggle presets"* | `settings` | Lists presets/custom components with GUI & terminal previews and inline enable/disable |
| *"Show checkout-api APM latency and error rate for the last 1h"* | `view` | Renders `chart` + `kv` + `table` + `code` blocks with no custom build (see [datadog-ui example skill](./examples/skills/datadog-ui/SKILL.md)) |

## Setup

Published on **npm** (`mcp-app-components`) and the **Official MCP Registry** (`io.github.OseungKwon/mcp-app-components`).

### Quick start (`npx` / MCP hosts)

**Antigravity**

- **MCP server only**: add the `mcp_config.json` snippet below (same as other MCP hosts).
- **Plugin (MCP server + auto UI routing rules + skill)**:
  ```bash
  npx -y mcp-app-components@latest install antigravity
  ```
  Then enable **`mcp-app-components`** in **Customizations / Plugins** (restart Antigravity if it does not appear immediately). You can invoke it via `/mcp-app-component` or call `view`, `save_component`, `settings`, etc. directly.

**Claude Desktop · Cursor · VS Code (`mcp.json` / `mcp_config.json`)**

```json
{
  "mcpServers": {
    "mcp-app-components": {
      "command": "npx",
      "args": ["-y", "mcp-app-components@latest"]
    }
  }
}
```

**Claude Code**

```text
# Plugin (MCP server + skill)
/plugin marketplace add OseungKwon/mcp-app-components
/plugin install mcp-app-components
```

```bash
# MCP server only
claude mcp add mcp-app-components -- npx -y mcp-app-components@latest
```

**Codex CLI / Codex App**

```bash
codex mcp add mcp-app-components -- npx -y mcp-app-components@latest
```

> If you use `nvm` with the Codex macOS GUI app, install globally (`npm install -g mcp-app-components@latest`) and register the absolute paths to `node` and `mcp-app-components`.

### Usage

Talk to your agent naturally, or name the server/tool explicitly (`mcp-app-components`'s `view`, `save_component`, `change_component`, `settings`, `command_review`):

- *"Show API latency `[14, 22, 48, 84, 35, 25]` as a chart and table using `mcp-app-components` `view`"*
- *"Create a reusable pre-deploy checklist card with `save_component`"*
- *"Enable `command-reviewer`"* / *"Delete the checklist card"* (`change_component`)
- *"Open `mcp-app-components` `settings` to see installed cards"*
- *"Review `kubectl rollout restart deployment/api -n production` with `command_review`"*

Read-only tools (`view`, `settings`, `ui_state`, `get_ui_payload`, and `presenter` components without `prepare`/`execute`) expose MCP standard `readOnlyHint: true` annotations so supporting hosts can reduce repeated confirmation prompts.

Built-in UI labels default to English (`en`) and auto-detect Korean (`ko`) from `LANG`/`LC_ALL`/`LC_MESSAGES`. You can override this explicitly with `MCP_APP_COMPONENTS_LANG=en` or `MCP_APP_COMPONENTS_LANG=ko` in your MCP server `env`.

### From source

```bash
npm install
npm run build
npm test
```

Add the server to your MCP client config (Claude Desktop, Cursor, Antigravity, etc.). Pass `--with <ids>` or `--all` to enable optional presets (or leave args bare to start with `view` + `settings` only):

```json
{
  "mcpServers": {
    "mcp-app-components": {
      "command": "node",
      "args": [
        "/path/to/mcp-app-components/packages/core-runtime/dist/index.js",
        "--with",
        "command-reviewer"
      ]
    }
  }
}
```

You can also toggle presets dynamically without editing `mcp.json` (`npm run add:component -- command-reviewer` updates `~/.mcp-app-components/config.json` and hot-reloads the running server). To create custom components, see [docs/CUSTOM_COMPONENT_GUIDE.md](./docs/CUSTOM_COMPONENT_GUIDE.md) or use the bundled [mcp-app-component skill](./skills/mcp-app-component/SKILL.md).

### Create your own cards in the conversation

No commands needed. Ask your agent, for example "make a card that shows the pre-release checklist as a table".
The agent sends the card source through `save_component`; the approval screen (GUI approval bar or the terminal approval prompt) shows the full source and its risks.
Once you approve, it is saved to `~/.mcp-app-components/components/<id>/manifest.ts` and enabled right away. Edits work the same way, with the changed lines shown for approval.
The approval screen shows the agent's plain-language explanation (AI explanation) next to what the server itself found in the code — commands, network, files, environment variables — with line numbers (server check). If they disagree, a warning goes on top and the risk is raised.

To turn a card off, back on, or delete it, just say so ("delete the todo-board card"). The agent uses `change_component`, you approve it the same way, and deletes are backed up to `~/.mcp-app-components/.backups` first.
Agent-written code never runs before approval, and an install that fails to load is rolled back. Your cards and the enabled list live in `~/.mcp-app-components`, so they survive reboots and reinstalls.

To create files yourself instead, run `npm run create:component -- <id> --user` to scaffold a build-less component (a single `manifest.ts`) in `~/.mcp-app-components/components`. Shared team folders can be added with `MCP_APP_COMPONENTS_PATH`. See [docs/EXTERNAL_COMPONENTS.md](./docs/EXTERNAL_COMPONENTS.md).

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
