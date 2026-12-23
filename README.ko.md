# mcp-app-components

[English](./README.md) | **한국어**

`@modelcontextprotocol/ext-apps`(MCP Apps) 기반의 MCP 서버 및 UI 컴포넌트 런타임입니다. GUI를 지원하는 MCP 호스트에서는 대시보드·리뷰어·테이블 같은 인터랙티브 React UI를 띄우고, 터미널 전용 에이전트에서는 24-bit TUI 오버레이나 유니코드 카드로 자동 폴백합니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture.png">
  <img alt="mcp-app-components Architecture" src="./docs/assets/architecture.png" width="100%">
</picture>

## 미리보기

대화 안에서 바로 장애를 확인하고, 승인 후 조치 결과까지 다음 턴으로 이어지는 실제 흐름입니다.

**1. 선언형 대시보드로 알림 즉시 확인 (`view`)** — 별도 React 빌드 없이 JSON만으로 전일·전주 비교 지표, 2열 차트, Pod 표를 한 화면에 표시합니다.

<img alt="Datadog CPU 알림 대시보드 (view)" src="./docs/assets/demo-datadog-alert.png" width="100%">

**2. 실행 전 위험 명령 검토 (`command_review`)** — AI 설명, 서버 확인, 예상 Diff, 영향 대상, 롤백 명령을 확인하고 1회 승인합니다.

<img alt="Command Reviewer 승인 카드" src="./docs/assets/demo-command-review.png" width="100%">

**3. 실행 결과 자동 동기화** — 승인 실행 결과가 채팅 다음 턴 컨텍스트로 바로 전달됩니다.

<img alt="Command Reviewer 실행 결과 동기화" src="./docs/assets/demo-command-result.png" width="100%">

## 주요 기능

### 1. 선언형 UI (`view`)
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
3. **MCP Elicitation (`elicitInput`)**: 승인 대기 작업을 위한 터미널 네이티브 확인 프롬프트. 입력 항목 없이 Accept(승인) · Decline · 취소만 씁니다
4. **유니코드 터미널 카드**: UI와 Elicitation을 모두 지원하지 않는 환경용 텍스트 카드. `structuredContent.terminalCard`에도 넣어, 글(content)을 모델에게 넘기지 않는 호스트에서도 보입니다

### 4. 승인 게이트 & 보안 경계
- **1회용 `ActionPlan` (`planHash` CAS)**: `approve_action_plan`, `cancel_action_plan`은 `visibility: ["app"]`으로 등록됩니다. `planHash`는 서버 기동마다 만드는 비밀 키로 HMAC 서명되어 모델이 재계산할 수 없고, UI 확장을 지원하지 않는 호스트(visibility를 해석하지 않는 터미널 호스트)에서는 서버가 `approve_action_plan` 호출 자체를 거부합니다. 터미널에서는 TUI 오버레이 또는 Elicitation 프롬프트로만 승인합니다.
- **승인자는 실행될 내용을 본다**: 시크릿 마스킹은 모델과 로그를 위한 것이므로, 명령 치환(`$( )`, 백틱)이 든 값은 마스킹하지 않고 원문을 보여 주며 위험도를 critical로 올립니다.
- **`SecretVault`**: 세션 단위로 시크릿을 보관하며 Origin 바인딩·TTL 만료·자동 마스킹을 적용해 모델 컨텍스트와 UI 로그 노출을 막습니다.
- **`network-guard` (헬퍼)**: `ipaddr.js`로 루프백·사설망·클라우드 메타데이터 대역을 판별하는 `safeFetch`를 제공합니다. HTTP를 직접 호출하는 커스텀 컴포넌트가 사용하는 헬퍼이며, 기본 컴포넌트에는 적용되어 있지 않습니다.

## 기본 도구 & 선택 프리셋

기본 실행 시에는 도구 스키마 부담을 줄이기 위해 범용 코어 도구(`view`, `settings`, `ui_state`)만 활성화됩니다. 도메인 컴포넌트는 Settings UI나 `--with`/`--all` 플래그, `npm run add:component`로 필요한 것만 선택 활성화(Opt-in)합니다.

| 도구 | 모드 | 기본 상태 | 역할 |
|---|---|---|---|
| `view` | 선언형 | **기본 활성** | 8종 블록(`chart`, `kv`, `table`, `code`, `diff`, `callout`, `actions`, `form`)으로 차트·표·카드·Diff 즉시 렌더링 |
| `settings` | 관리 UI | **기본 활성** | 컴포넌트 목록 탐색, GUI/터미널 프리뷰 확인, 프리셋 활성/비활성, 수정 요청, 커스텀 컴포넌트 삭제 |
| `ui_state` | 유틸리티 | **기본 활성** | 최근 UI 세션의 마스킹된 상태 스냅샷 조회 |
| `command_review` | Executor | 선택 (`command-reviewer`) | `git`, `kubectl`, `docker`, `terraform`, `aws`, `rm` 등 모든 셸/CLI 명령 실행 전 위험도·사이드이펙트·diff·롤백을 검토하고 승인 후 1회 실행 |

### 사용 예시

| 에이전트 앱에서 입력 예시 | 호출 도구 | 동작 |
|---|---|---|
| *"`kubectl rollout restart deployment/api -n production` 실행 전에 검토해줘"* | `command_review` | 위험도 분석, 시크릿 마스킹, 롤백 명령 추론, diff 확인 후 1회 승인 실행 |
| *"설정 열어서 프리셋 프리뷰 보여줘"* | `settings` | 프리셋·커스텀 컴포넌트 목록과 GUI/터미널 프리뷰를 보고 즉시 활성/비활성 |
| *"checkout-api 최근 1시간 APM 지연시간과 에러율을 표와 차트로 보여줘"* | `view` | 별도 빌드 없이 `chart` + `kv` + `table` + `code` 블록으로 렌더링 ([datadog-ui 예시 스킬](./examples/skills/datadog-ui/SKILL.md)) |

## 설치 및 연결

**npm** (`mcp-app-components`)과 **공식 MCP Registry** (`io.github.OseungKwon/mcp-app-components`)에 배포되어 있습니다.

### 빠른 시작 (`npx` / MCP 호스트 등록)

**Antigravity**

- **MCP 서버만 연결**: 아래 `mcp_config.json` 스니펫을 그대로 추가합니다.
- **플러그인으로 연결 (MCP 서버 + 자동 UI 라우팅 규칙 + 스킬)**:
  ```bash
  npx -y mcp-app-components@latest install antigravity
  ```
  그다음 **Customizations / Plugins**에서 **`mcp-app-components`**를 활성화합니다(바로 보이지 않으면 Antigravity 앱 재시작). `/mcp-app-component` 스킬이나 `view`, `save_component`, `settings` 등의 도구를 바로 호출할 수 있습니다.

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
# 플러그인 (MCP 서버 + 스킬 함께 설치)
/plugin marketplace add OseungKwon/mcp-app-components
/plugin install mcp-app-components
```

```bash
# MCP 서버만 등록
claude mcp add mcp-app-components -- npx -y mcp-app-components@latest
```

**Codex CLI / Codex 앱**

```bash
codex mcp add mcp-app-components -- npx -y mcp-app-components@latest
```

> `nvm` 환경에서 Codex macOS GUI 앱을 쓰는 경우, 전역 설치(`npm install -g mcp-app-components@latest`) 후 `node`와 `mcp-app-components`의 절대 경로로 등록하면 안정적으로 연결됩니다.

### 사용법

자연어로 요청하거나, 서버와 도구 이름을 함께 적으면 더 정확하게 호출됩니다 (`mcp-app-components`의 `view`, `save_component`, `change_component`, `settings`, `command_review`):

- *"API 지연 시간 `14, 22, 48, 84, 35, 25ms`를 `mcp-app-components` `view`로 차트랑 표로 보여줘"*
- *"배포 전 체크리스트를 표로 보여 주는 카드 만들어줘 (`save_component`)"*
- *"`command-reviewer` 켜줘"* / *"체크리스트 카드 지워줘"* (`change_component`)
- *"`mcp-app-components` `settings` 보여줘"*
- *"`kubectl rollout restart deployment/api -n production` 실행 전에 `command_review`로 검토해줘"*

읽기 전용 도구(`view`, `settings`, `ui_state`, `get_ui_payload` 및 `prepare`/`execute` 없는 `presenter` 컴포넌트)는 MCP 표준 `readOnlyHint: true` annotations를 노출하므로, 이를 지원하는 호스트에서는 반복 확인 창을 줄일 수 있습니다.

내장 UI 라벨은 기본 영문(`en`)이며 `LANG`/`LC_ALL`/`LC_MESSAGES`가 한국어면 자동으로 `ko`를 선택합니다. MCP 서버 `env`에 `MCP_APP_COMPONENTS_LANG=en` 또는 `ko`를 넣어 직접 고정할 수도 있습니다.

### 소스에서 직접 빌드

```bash
npm install
npm run build
npm test
```

MCP 클라이언트 설정(Claude Desktop, Cursor, Antigravity 등)에 서버를 등록합니다. 필요한 프리셋만 `--with`로 넘기거나 `--all`을 붙일 수 있습니다(옵션 없이 실행하면 `view` + `settings`만 활성화).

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

`mcp.json`을 수정하지 않고도 `npm run add:component -- command-reviewer`로 `~/.mcp-app-components/config.json`을 갱신하면 실행 중인 서버에 핫 리로드로 즉시 반영됩니다. 커스텀 컴포넌트를 직접 추가하고 싶다면 [docs/CUSTOM_COMPONENT_GUIDE.md](./docs/CUSTOM_COMPONENT_GUIDE.md) 또는 동봉된 [mcp-app-component 스킬](./skills/mcp-app-component/SKILL.md)을 참고하세요.

### 대화로 내 카드 만들기

명령을 칠 필요 없이 에이전트에게 말로 요청하면 됩니다.

1. "배포 전에 확인할 체크리스트를 표로 보여 주는 카드 만들어 줘"
2. 에이전트가 `save_component`로 카드 소스를 넘기면, 승인 화면(GUI 승인 바 · 터미널 승인 프롬프트)에 전체 소스와 위험 요소가 표시됩니다.
3. 승인하면 `~/.mcp-app-components/components/<id>/manifest.ts`에 저장되고 바로 켜집니다. 고칠 때도 "버튼 하나 더 넣어 줘"처럼 말하면 바뀐 부분을 보여 주고 다시 승인받습니다.

승인 화면에는 에이전트가 쓴 쉬운 말 설명(AI 설명)과, 서버가 코드에서 직접 찾은 능력(명령 실행 · 인터넷 접속 · 파일 · 환경 변수)을 줄 번호와 함께 보여 줍니다(서버 확인). 둘이 다르면 경고를 맨 위에 띄우고 위험도를 올립니다.

4. 끄거나 다시 켜거나 지울 때도 "todo-board 카드 지워 줘"처럼 말하면 됩니다. 에이전트가 `change_component`로 요청하고 똑같이 승인받습니다. 지울 때는 먼저 `~/.mcp-app-components/.backups`에 복사해 두므로 "다시 살려 줘"로 되돌릴 수 있습니다.

에이전트가 쓴 코드는 승인 전에는 실행되지 않고, 승인 후 불러오기에 실패하면 자동으로 되돌립니다. 만든 카드와 켜 둔 목록은 모두 `~/.mcp-app-components`에 있어서, 재부팅하거나 이 저장소를 다시 받아도 그대로 남습니다.

직접 파일로 만들고 싶다면 `npm run create:component -- <id> --user`로 `~/.mcp-app-components/components`에 빌드 없는 컴포넌트(`manifest.ts` 한 파일)를 만드세요. 팀이 함께 쓰는 폴더는 `MCP_APP_COMPONENTS_PATH`로 추가할 수 있습니다. 자세한 내용은 [docs/EXTERNAL_COMPONENTS.md](./docs/EXTERNAL_COMPONENTS.md)를 참고하세요.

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
