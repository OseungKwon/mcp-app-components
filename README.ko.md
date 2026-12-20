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

## 기본 도구 & 선택 프리셋

기본 실행 시에는 도구 스키마 부담을 줄이기 위해 범용 코어 도구(`render_ui`, `open_component_manager`, `get_ui_session_state`)만 활성화됩니다. 도메인 컴포넌트는 Component Manager UI나 `--with`/`--all` 플래그, `npm run add:component`로 필요한 것만 선택 활성화(Opt-in)합니다.

| 도구 | 모드 | 기본 상태 | 역할 |
|---|---|---|---|
| `render_ui` | 선언형 | **기본 활성** | 8종 블록(`chart`, `kv`, `table`, `code`, `diff`, `callout`, `actions`, `form`)으로 즉시 대시보드 렌더링 |
| `open_component_manager` | 관리 UI | **기본 활성** | 컴포넌트 목록 탐색, GUI/터미널 프리뷰 확인, 프리셋 활성/비활성, 수정 요청, 커스텀 컴포넌트 삭제 |
| `get_ui_session_state` | 유틸리티 | **기본 활성** | 최근 UI 세션의 마스킹된 상태 스냅샷 조회 |
| `open_aws_cli_reviewer` | Executor | 선택 (`aws-cli-reviewer`) | AWS 리소스 변경 전 diff, 롤백 명령, 예상 비용, 출처(provenance)를 보여주고 승인 후 실행 |
| `open_curl_viewer` | Executor | 선택 (`curl-viewer`) | HTTP/cURL 요청을 파싱·검사하고 실행 (상태 변경 및 사설망 요청은 승인 필요) |
| `open_pr_reviewer` | Presenter | 선택 (`pr-reviewer`) | PR 파일별 위험도·diff를 탐색하고 리뷰 결정을 `submit_ui_action`으로 에이전트에 전달 |
| `open_sql_result_viewer` | Presenter | 선택 (`sql-result-viewer`) | SQL 조회 결과를 표로 보여주고 선택한 행을 에이전트로 전달 |

### 사용 예시

| 에이전트 앱에서 입력 예시 | 호출 도구 | 동작 |
|---|---|---|
| *"POST https://api.example.com/v1/orders cURL 요청을 검사하고 실행해줘"* | `open_curl_viewer` | 헤더·바디 파싱 및 시크릿 마스킹 후 승인 게이트를 거쳐 실행 |
| *"EC2 보안 그룹 변경 전에 AWS 리뷰어로 diff랑 롤백 명령 확인해줘"* | `open_aws_cli_reviewer` | dry-run diff, 롤백 명령, 예상 비용, 출처(provenance)를 표시하고 1회 승인 실행 |
| *"방금 조회한 PR #42 변경사항을 PR 리뷰어로 띄워줘"* | `open_pr_reviewer` | 파일별 diff를 탐색하고 선택한 리뷰 액션을 `submit_ui_action`으로 에이전트에 전달 |
| *"조회한 주문 쿼리 결과를 SQL 뷰어로 보여줘"* | `open_sql_result_viewer` | 표로 결과를 표시하고 사용자가 고른 행만 다음 작업으로 체이닝 |
| *"checkout-api 최근 1시간 APM 지연시간과 에러율을 대시보드로 보여줘"* | `render_ui` | 별도 빌드 없이 `chart` + `kv` + `table` + `code` 블록으로 렌더링 ([datadog-ui 예시 스킬](./examples/skills/datadog-ui/SKILL.md)) |

## 설치 및 연결

```bash
npm install
npm run build
npm test
```

MCP 클라이언트 설정(Claude Desktop, Cursor, Antigravity 등)에 서버를 등록합니다. 필요한 프리셋만 `--with`로 넘기거나 `--all`을 붙일 수 있습니다(옵션 없이 실행하면 `render_ui`만 활성화).

```json
{
  "mcpServers": {
    "mcp-app-components": {
      "command": "node",
      "args": [
        "/path/to/mcp-app-components/packages/core-runtime/dist/index.js",
        "--with",
        "curl-viewer,pr-reviewer"
      ]
    }
  }
}
```

`mcp.json`을 수정하지 않고도 `npm run add:component -- curl-viewer`로 `mcp-app-components.json`을 갱신하면 실행 중인 서버에 핫 리로드로 즉시 반영됩니다. 커스텀 컴포넌트를 직접 추가하고 싶다면 [docs/CUSTOM_COMPONENT_GUIDE.md](./docs/CUSTOM_COMPONENT_GUIDE.md) 또는 동봉된 [mcp-app-component 스킬](./skills/mcp-app-component/SKILL.md)을 참고하세요.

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
