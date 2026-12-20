# mcp-app-components

[English](./README.md) | **한국어**

`@modelcontextprotocol/ext-apps`(MCP Apps) 기반의 MCP 서버 및 UI 컴포넌트 런타임입니다. GUI를 지원하는 MCP 호스트에서는 대시보드·리뷰어·테이블 같은 인터랙티브 React UI를 띄우고, 터미널 전용 에이전트에서는 24-bit TUI 오버레이나 유니코드 카드로 자동 폴백합니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture.png">
  <img alt="mcp-app-components Architecture" src="./docs/assets/architecture.png" width="100%">
</picture>

## 주요 기능

### 1. 선언형 UI (`render_ui`)
React 앱을 따로 빌드하지 않고 JSON 블록만으로 대시보드를 바로 렌더링합니다. `chart`, `kv`, `table`, `code`, `diff`, `callout`, `actions`, `form` 8종 블록을 지원합니다.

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

### 2. 커스텀 MCP App 컴포넌트 (`presenter` / `executor`)
전용 React 뷰를 `ui://` 리소스(`@modelcontextprotocol/ext-apps`)로 번들해 등록합니다. `packages/components/*`를 런타임에 동적 스캔하며 `fs.watch`와 `tools/list_changed`로 핫 리로드를 지원합니다.

| 모드 | 실행 흐름 | 승인 게이트 | 용도 |
|---|---|---|---|
| `presenter` | 입력 → UI 표시 → `submit_ui_action` | 없음 | 다른 MCP/CLI 데이터를 시각화하고 사용자 선택 결과를 반환 |
| `executor` | `prepare` (dry-run/diff) → 승인 → `execute` | 상태 변경 시 필수 | HTTP/cURL, AWS CLI 등 부작용이 있는 명령 실행 |

### 3. 호스트별 렌더링 폴백
`toUiDocument`를 구현한 컴포넌트는 호스트 기능에 따라 아래 순서로 자동 렌더링됩니다.

1. **GUI 호스트 (`io.modelcontextprotocol/ui`)**: 호스트 테마·CSS 변수가 동기화된 MCP Apps 샌드박스 iframe
2. **터미널 PTY 오버레이 (`AGENT_UI_OVERLAY_SOCK`)**: Braille 차트와 키보드 승인을 지원하는 24-bit TrueColor TUI
3. **MCP Elicitation (`elicitInput`)**: 승인 대기 작업을 위한 터미널 네이티브 확인 프롬프트
4. **유니코드 터미널 카드**: UI와 Elicitation을 모두 지원하지 않는 환경용 텍스트 카드

### 4. 승인 게이트 & 보안 경계
- **1회용 `ActionPlan` (`planHash` CAS)**: `approve_action_plan`, `cancel_action_plan`은 `visibility: ["app"]`으로 등록되어 LLM이 직접 호출할 수 없습니다.
- **`SecretVault`**: 세션 단위로 시크릿을 보관하며 Origin 바인딩·TTL 만료·자동 마스킹을 적용해 모델 컨텍스트와 UI 로그 노출을 막습니다.
- **`network-guard`**: `ipaddr.js`로 루프백·사설망·클라우드 메타데이터 대역을 판별해 미승인 요청을 차단합니다.

## 기본 제공 도구

| 도구 | 모드 | 역할 |
|---|---|---|
| `render_ui` | 선언형 | 8종 블록(`chart`, `kv`, `table`, `code`, `diff`, `callout`, `actions`, `form`)으로 즉시 대시보드 렌더링 |
| `open_aws_cli_reviewer` | Executor | AWS 리소스 변경 전 diff, 롤백 명령, 예상 비용, 출처(provenance)를 보여주고 승인 후 실행 |
| `open_curl_viewer` | Executor | HTTP/cURL 요청을 파싱·검사하고 실행 (상태 변경 및 사설망 요청은 승인 필요) |
| `open_pr_reviewer` | Presenter | PR diff를 탐색하고 리뷰 액션을 에이전트로 전달 |
| `open_sql_result_viewer` | Presenter | SQL 조회 결과를 표로 보여주고 선택한 행을 에이전트로 전달 |
| `get_ui_session_state` | 유틸리티 | 최근 UI 세션의 마스킹된 상태 스냅샷 조회 |

## 설치 및 연결

```bash
npm install
npm run build
npm test
```

MCP 클라이언트 설정(Claude Desktop, Cursor, Antigravity 등)에 서버를 등록합니다.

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

커스텀 컴포넌트를 직접 추가하고 싶다면 [docs/CUSTOM_COMPONENT_GUIDE.md](./docs/CUSTOM_COMPONENT_GUIDE.md) 또는 동봉된 [mcp-app-component 스킬](./skills/mcp-app-component/SKILL.md)을 참고하세요.

## 저장소 구조

```text
packages/
├── core-runtime/     # MCP 서버(@modelcontextprotocol/ext-apps), 동적 로더, 승인 스토어, SecretVault
├── ui-kit/           # React 브리지 훅(useAgentUiBridge) 및 공통 UI 컴포넌트
├── tui-overlay/      # 24-bit TrueColor PTY 오버레이 및 Braille 차트
└── components/       # 기본 내장 컴포넌트 및 universal-view
scripts/              # create-component, list-components CLI
skills/               # 에이전트 스킬 (mcp-app-component)
plugins/              # 호스트별 플러그인 매니페스트
docs/                 # 가이드 문서 및 아키텍처 다이어그램
```

## 라이선스

MIT
