# mcp-app-components

[English](./README.md) | **한국어**

공식 **MCP Apps** (`@modelcontextprotocol/ext-apps`) 표준 위에서 동작하는 개발자용 인터랙티브 UI 컴포넌트 & 런타임입니다. **24-bit TrueColor 터미널 TUI 폴백**, **2단계 승인 게이트**, **시크릿 격리**를 기본 제공합니다.

## 왜 만들었나요?

공식 **MCP Apps** 확장(`io.modelcontextprotocol/ui`)을 쓰면 MCP 서버가 Claude Desktop, Cursor, Antigravity, ChatGPT 같은 호스트 안에 샌드박스 iframe 형태의 인터랙티브 UI(`ui://`)를 띄울 수 있습니다. 하지만 실제 개발자 도구를 만들다 보면 프로토콜만으로는 해결되지 않는 세 가지 문제가 남습니다.

1. **터미널 전용 에이전트 소외** — CLI 기반 코딩 에이전트는 iframe을 띄울 수 없습니다.
2. **상태 변경 작업의 안전장치 부족** — LLM 인자만으로 승인을 우회하거나 시크릿이 모델 컨텍스트에 노출되어서는 안 됩니다.
3. **간단한 조회까지 React 앱을 새로 빌드해야 하는 부담** — 대시보드나 표 하나 띄우려고 매번 커스텀 앱을 만들기는 무겁습니다.

`mcp-app-components`는 `@modelcontextprotocol/ext-apps` 위에 이 세 가지를 하나의 런타임으로 묶어 해결합니다.

- **듀얼 서피스 렌더링 (GUI + 터미널)**: MCP Apps를 지원하는 호스트에서는 번들된 React 뷰를 띄우고, 터미널 전용 호스트에서는 공통 `UiDocument` IR을 통해 **24-bit TrueColor PTY TUI 오버레이**, **MCP Elicitation**, **유니코드 터미널 카드**로 자동 폴백합니다.
- **2단계 승인 게이트 & 시크릿 격리**: `executor` 컴포넌트는 불변 1회용 `ActionPlan`(`planHash` CAS)을 생성하며, UI 전용 도구(`visibility: ["app"]`)나 터미널 승인 채널로만 실행할 수 있습니다. `SecretVault` 마스킹과 `network-guard` SSRF 차단도 함께 동작합니다.
- **선언형 블록 + 커스텀 React 뷰어 공존**: 단순 대시보드는 빌드 없이 `render_ui`(8종 블록)로 바로 띄우고, 전용 인터랙션이나 승인 게이트가 필요할 때만 `presenter` / `executor` 컴포넌트를 스캐폴딩(`fs.watch` 핫 리로드 지원)해 확장합니다.

## 아키텍처

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture.png">
  <img alt="mcp-app-components Architecture" src="./docs/assets/architecture.png" width="100%">
</picture>

## 기본 제공 도구 & 컴포넌트

| 도구 | 모드 | 설명 |
|---|---|---|
| `render_ui` | 선언형 | 8종 블록(`chart`, `kv`, `table`, `code`, `diff`, `callout`, `actions`, `form`)으로 빌드 없이 즉시 대시보드 렌더링 |
| `open_aws_cli_reviewer` | Executor | AWS 리소스 변경 전 diff·롤백·비용·출처(provenance) 검토 및 승인 실행 |
| `open_curl_viewer` | Executor | HTTP/cURL 요청 검사 및 실행 (상태 변경·사설망 요청 시 승인 게이트 적용) |
| `open_pr_reviewer` | Presenter | PR diff·리뷰 뷰어 (`submit_ui_action`으로 다음 도구 체이닝) |
| `open_sql_result_viewer` | Presenter | SQL 쿼리 결과 표 및 행 선택 결과 역전달 |
| `get_ui_session_state` | 유틸리티 | 최신 마스킹된 UI 세션 상태 스냅샷 조회 |

## 빠른 시작

```bash
npm install
npm run build
npm test
```

사용 가능한 선언형 블록과 커스텀 컴포넌트 목록 조회:

```bash
npm run list:components
# 스크립트·에이전트용 JSON 출력
npm run list:components -- --json
```

새 커스텀 컴포넌트 스캐폴딩:

```bash
npm run create:component -- my-viewer --title "My Viewer" --mode presenter
```

## MCP 클라이언트 설정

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

## 저장소 구조

```text
mcp-app-components/
├── packages/
│   ├── core-runtime/     # MCP Apps 서버(@modelcontextprotocol/ext-apps), 승인 게이트, SecretVault
│   ├── ui-kit/           # 공통 React 브리지(useAgentUiBridge) 및 UI 컴포넌트
│   ├── tui-overlay/      # 24-bit TrueColor PTY 오버레이 및 Braille 차트
│   └── components/       # 기본 내장 MCP App 컴포넌트 및 universal-view
├── scripts/              # create-component, list-components CLI
├── skills/               # 에이전트 스킬 (mcp-app-component: 목록 조회·시안 비교·스캐폴딩)
├── plugins/              # 호스트별 플러그인 매니페스트
└── docs/                 # 아키텍처 구조도, 디자인 가이드, 커스텀 컴포넌트 가이드
```

## 라이선스

MIT
