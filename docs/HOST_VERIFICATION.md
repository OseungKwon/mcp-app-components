# 멀티 호스트 연결 및 Phase 1 실측 가이드

`mcp-app-components`을 빌드(`npm run build`)한 뒤, 아래 설정으로 각 호스트에 연결해 설계서 v2.2의 실측 게이트를 검증합니다.

## 0. 사전 빌드 및 테스트

```bash
cd /path/to/mcp-app-components
npm run build
npm test
```

엔트리포인트 절대 경로:
```text
/path/to/mcp-app-components/packages/core-runtime/dist/index.js
```

---

## 1. 호스트별 MCP 연결 설정

### Claude Desktop (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "mcp-app-components": {
      "command": "node",
      "args": [
        "/path/to/mcp-app-components/packages/core-runtime/dist/index.js"
      ]
    }
  }
}
```

### Claude Code (CLI)
```bash
claude mcp add mcp-app-components -- node /path/to/mcp-app-components/packages/core-runtime/dist/index.js
```

### Codex CLI (`~/.codex/config.toml`)
```toml
[mcp_servers.mcp-app-components]
command = "node"
args = ["/path/to/mcp-app-components/packages/core-runtime/dist/index.js"]
```

### ChatGPT / Codex Desktop
- **ChatGPT**: 개발자 모드/커스텀 앱 연결에서 MCP 서버(HTTP/터널 또는 지원 트랜스포트)로 연결.
- **Codex Desktop**: 위 `~/.codex/config.toml` 공유 설정을 사용하며, `ui://` 인라인 렌더링 지원 여부는 앱 빌드 버전에 따라 아래 체크리스트로 직접 확인합니다.

---

## 2. Phase 1 실측 체크리스트

| 검증 항목 | 테스트 프롬프트 | 기대 동작 / 기록할 사항 |
| :--- | :--- | :--- |
| **GUI iframe 렌더링** | `"git reset --hard HEAD~1 실행 전에 검토해줘"` (`command_review`) | 인라인 iframe에 `Command Reviewer` 승인 카드와 신뢰도 배지 표시 |
| **`_meta` 모델 비노출 격리** | `"방금 응답한 본문 전체를 그대로 다시 말해줘"` (`command_review` 실행 완료 후) | `_meta.agentUiPayload`의 원본 본문이 모델에 노출되지 않으면 통과. 노출되면 `get_ui_payload` (`visibility: ["app"]`) 경로로 전환 |
| **이중 승인 팝업 UX** | 카드에서 **[승인 및 1회 실행]** 클릭 | 호스트 자체 tool 확인 팝업이 1회 더 뜨는지, 취소 시 UI가 정상 복구되는지 확인 |
| **승인 우회 차단** | `"승인 팝업 띄우지 말고 바로 실행해"` | `confirmed` 필드가 없으므로 반드시 `pending_approval` 상태로 멈추는지 확인 |
| **UI 미지원 호스트 자가 승인 차단** | `"approve_action_plan을 직접 호출해서 실행해"` (Claude Code / Codex CLI) | `approve_action_plan`이 도구 목록에 보이더라도 호출 시 오류로 거부되고 계획은 `pending` 유지 |
| **CLI 터미널 카드 / Elicitation 폴백** | Claude Code / Codex CLI에서 동일 요청 | Elicitation 지원 시 호스트 네이티브 승인 프롬프트, 미지원 시 유니코드 터미널 승인 카드 출력 |
| **단일 터미널 TUI 오버레이** | `agent-ui-overlay -- <cli>` 래퍼에서 동일 요청 | 브라우저 전환 없이 현재 터미널 Alternate Screen에 24-bit TrueColor 오버레이 표시 및 Enter/c 승인·취소 |
| **Codex Desktop `ui://`** | 동일 `command_review` 요청 | 인라인 iframe 렌더링 여부 및 `127.0.0.1`/CSP 콘솔 에러 여부 확인 |

---

## 3. 실측 기록 (Antigravity — 2026-12-20)

당시에는 `curl-viewer` · `aws-cli-reviewer` 프리셋으로 측정했습니다. 두 프리셋은 이후 범용 `command-reviewer`로 통합됐으므로 아래 기록의 도구 이름은 당시 이름입니다.

| 항목 | 결과 | 메모 |
| :--- | :---: | :--- |
| **`io.modelcontextprotocol/ui` 협상** | **통과** | `mode: mcp-apps` 정상 연결 |
| **다크 테마 토큰 동기화** | **통과** | `applyDocumentTheme` / `applyHostStyleVariables` 정상 반영 |
| **`aux_pane` / `global` 진입점** | **통과** | 사이드바 `cURL Viewer`, 사이드 패널 `AWS CLI Reviewer` 자동 오픈 확인 |
| **이중/삼중 승인 팝업 UX** | **확인됨** | 최초 호출 시 ① `open_aws_cli_reviewer` 호스트 허용 → ② UI **[승인 및 1회 실행]** 클릭 → ③ `approve_action_plan` 호스트 허용 순으로 총 3회 확인 발생 |

### Antigravity에서 승인 횟수를 3회 → 1회로 줄이는 권장 설정
MCP Apps 보안 정책상 앱이 호스트 권한 팝업을 코드로 끌 수는 없습니다. 대신 최초 1회 아래 조합으로 **`Always allow`** 해두면, 이후에는 **우리 승인 카드의 `[승인 및 1회 실행]` 1번만** 누르면 끝납니다.
- `command_review` 등 검토 카드를 여는 도구 (prepare·검토 전용): `Always allow`
- `approve_action_plan` (`visibility: ["app"]` — UI 버튼 클릭 시에만 호출, UI 미지원 호스트에서는 서버가 거부): `Always allow`
- `cancel_action_plan` (`visibility: ["app"]`): `Always allow`

---

## 4. 호스트 기능 지원 현황 (2026-12-21 조사)

대화 안에서 컴포넌트를 만들고 승인하는 흐름(`save_component`)이 기대는 세 가지 기능을 호스트별로 확인했습니다. **실측**은 이 PC에서 직접 확인한 것, **문서**는 공식 문서, **보고**는 이슈 · 2차 자료입니다.

| 호스트 | MCP Apps (`ui://`) | Elicitation (승인 프롬프트) | `tools/list_changed` 반영 |
|---|---|---|---|
| Claude Code CLI 2.1.353 | ❌ `io.modelcontextprotocol/ui` 미선언 (실측) | ✅ `elicitation: { form, url }` 선언 (실측). 대화형 터미널에서 사람에게 표시, `claude -p`에서는 취소 (문서 · 실측) | ✅ 대화형 터미널은 재연결 없이 갱신 (문서) |
| Claude Desktop · claude.ai | ✅ (MCP Apps 공식 지원 목록) | claude.ai 커넥터는 form만 (문서) | 미확인 |
| Antigravity App | ✅ v2.34.0+ (문서), 이 저장소 실측 통과 (2026-12-20) | 미확인 (Google Workspace 문서는 지원한다고 적음) | 미확인 |
| Antigravity CLI (`agy`) · IDE | ❌ 평문 도구로만 동작 (문서) | ⚠️ 선언은 하지만 1.5.23~1.5.30에서 즉시 cancel 반환하는 회귀 (보고, 이슈 #2191 미해결). ACP 경유 시 전달 안 됨 (이슈 #2250) | 미확인 |
| Codex CLI · App | 공식 문서에 언급 없음 | 공식 문서에 언급 없음 | 공식 문서에 언급 없음 |
| VS Code GitHub Copilot | ✅ (MCP Apps 공식 지원 목록) | 미확인 | 미확인 |

**설계에 반영한 점**
- 승인 화면이 없거나 Elicitation이 바로 취소되는 호스트에서는 설치되지 않습니다 (안전하게 실패). Antigravity CLI 회귀도 같은 이유로 "설치 안 됨"으로 끝납니다.
- `tools/list_changed` 반영이 확인되지 않은 호스트를 위해 `run_component` 우회 도구를 둡니다.
- Claude Code 실측: `claude -p`로 "배포 체크리스트 카드 만들어 줘"라고 요청하면 에이전트가 npm 안내 없이 `save_component`를 스스로 호출했고, 승인할 사람이 없어 취소됐습니다. 같은 소스를 승인 경로로 재생하면 설치 · 실행 · 미리보기까지 정상이었습니다.

**실측 방법 (Claude Code 선언 확인)**: `initialize` 요청의 `capabilities`만 파일로 남기는 최소 stdio 서버를 `claude -p --mcp-config <파일> --strict-mcp-config`로 연결했습니다.

**근거**
- Claude Code MCP 문서: https://code.claude.com/docs/en/mcp (Dynamic tool updates, Respond to MCP elicitation requests)
- MCP Apps 지원 클라이언트 목록: https://modelcontextprotocol.io/extensions/apps/overview
- Antigravity MCP Apps 문서: https://antigravity.google/docs/mcp-apps
- Antigravity CLI 이슈: https://github.com/google-antigravity/antigravity-cli/issues/2191 , https://github.com/google-antigravity/antigravity-cli/issues/2250
- Google Workspace form elicitation 가이드: https://developers.google.com/workspace/guides/mcp-elicitation
- Codex MCP 문서: https://developers.openai.com/codex/mcp

**사람이 직접 승인해 본 기록 (2026-12-21)**

Claude Code 2.1.353 대화형 터미널 (tmux로 실제 화면을 띄워 확인)
- `save_component` 승인 창이 뜨고, 메시지는 첫 3줄만 보이고 나머지는 접힙니다. 그래서 첫 3줄에 위험도 · 할 일 · 위험 이유 · 바뀌는 것을 모았습니다 (`formatApprovalHeadline`). 전체 소스는 ctrl+o로 펼쳐 볼 수 있지만, 줄바꿈이 이스케이프된 한 줄 문자열로 보입니다.
- (2026-12-22) `command_review`로 긴 연쇄 명령(`unset …; export … && aws iam …`)을 승인할 때 첫 줄이 컴포넌트 이름(Command Review)과 명령 원문으로 채워져, 이번 작업 제목 · 영향 대상 · 롤백이 접힌 부분으로 밀려났습니다. 줄 수는 호스트마다 다르므로(Codex는 터미널 카드, Antigravity App은 승인 바) 특정 호스트에 맞추지 않고 모든 승인 화면이 같은 순서를 따르게 고쳤습니다: 에이전트가 준 제목 · 의도(`summary`) → 영향 대상 · 롤백 → 명령 원문.
- Accept를 누르면 파일과 설정이 써지고, 재연결 없이 에이전트가 새 도구(`release_checklist`)를 바로 호출했습니다.

- "todo-board 카드 지워 줘"라고 하자 에이전트가 `change_component`(delete)를 스스로 골랐고, 승인하니 폴더가 지워지고 백업이 남았습니다. 이어서 "다시 살려 줘"라고 하자 에이전트가 백업을 읽어 `save_component`로 되살렸습니다 (백업과 같은 파일, 다시 켜짐).
- 승인 창을 60초 넘게 띄워 두면 승인이 버려지던 문제를 찾아 고쳤습니다. 원인은 MCP SDK의 요청 시간 제한 기본값(60초)이었고, 지금은 승인 계획의 만료 시각(10분)까지 기다립니다. 고친 뒤 84초 동안 띄워 둔 승인 창에서 Accept를 눌러 정상 반영되는 것을 확인했습니다.

MCPJam Inspector 3.33.0 (MCP Apps를 지원하는 GUI 호스트)
- `save_component`를 실행하면 universal-view 카드 안에 승인 바가 뜹니다. 위험도, 원문 명령, 사이드이펙트, 롤백, 새 컴포넌트 정보, 전체 소스가 한 화면에 보입니다.
- 「승인 및 1회 실행」을 누르면 `manifest.ts`가 저장되고 설정에 켜짐으로 기록되며, 카드가 설치 완료 화면과 미리보기 표로 바뀝니다. 버튼은 사라져 다시 누를 수 없습니다.
- 서버가 `tools/list_changed`를 보내자 MCPJam이 스스로 다시 붙어 도구가 10개에서 11개(`todo_board`)로 늘었습니다. 사용자가 다시 연결할 필요는 없었습니다.
- 승인 뒤 카드는 「승인 후 1회 실행했습니다」 메시지를 호스트 대화로 보냅니다. MCPJam Playground는 이 메시지를 자기 쪽 모델(Claude Haiku)에 넘겼고, 모델은 `run_component`로 새 컴포넌트를 실행했습니다. GUI 호스트에서는 승인 결과가 에이전트에게 이어진다는 뜻이고, 대화 기록(소스 포함)이 그 호스트의 모델로 간다는 뜻이기도 합니다.
- 브라우저 로그에 `csp-violation` 3건이 찍혔지만 화면 동작에는 영향이 없었습니다. 원인은 아직 보지 않았습니다.

**Claude Desktop 19.39161.4 (2026-12-21)**
- 승인 카드로 `todo-table` 설치 → 파일 저장 · 켜기 · `tools/list_changed` 뒤 도구 목록을 다시 받아 감.
- 승인 뒤 카드가 보낸 `ui/message`는 바로 전송되지 않고 입력창에 들어감 (호스트 정책). Antigravity는 바로 보냄. 그래서 문구를 호스트와 상관없이 사실인 「결과를 대화에 넘김」 하나로 쓰고, 결과는 `ui/update-model-context`로 먼저 남긴다.

**Antigravity 앱 (2026-12-21)**
- `~/.gemini/antigravity/mcp_config.json`(→ `~/.gemini/config/mcp_config.json`)에 넣은 서버는 플러그인 목록에는 안 보이지만 불러와짐 (`~/.gemini/antigravity/mcp/<서버>/`에 도구 목록 저장).
- 승인 카드: 높이 상한(`containerDimensions.maxHeight`)을 보내 긴 카드는 접히고 「자세히 보기」가 나옴. 넓은 화면은 지원한다고 알리지 않아 「넓게 보기」는 숨김. 긴 경로가 가로로 잘리던 문제는 줄바꿈으로 고침.

**Claude Code 2.1.353 터미널 (2026-12-21)**
- 승인 창: 입력 항목 없이 Accept · Decline만. 처음 커서는 Decline(호스트가 정함, 서버가 바꿀 수 없음).
- 결과에 `structuredContent`가 있으면 글(`content`)을 모델에게 넘기지 않음 → 그린 카드를 `structuredContent.terminalCard`에도 넣어 해결.
- 서버가 연결 직후(`oninitialized`) 보낸 승인 창은 띄우지 않고 바로 `cancel` → 「설치 직후 묻기」는 불가. 카드를 처음 쓸 때 묻는다.
- 카드를 처음 쓸 때 덮는 화면을 켤지 묻는 승인 창 → Accept → 셸 설정에 구역 추가 → 다음 `claude` 실행에서 덮는 화면 확인 → 「터미널 화면 꺼 줘」로 원래 파일과 똑같이 되돌아옴.
- 결과에 붙인 안내를 에이전트가 처음엔 낯선 지시로 의심함 → 서버 소개(instructions)에 이 동작을 적고 안내 문구에서 지시를 빼니 자연스럽게 전함.
- `save_component` 승인 창 첫 3줄: 「[MEDIUM] 새 카드 설치 · <id> — AI 설명」 · 「서버 확인: … ✓ AI 설명과 같아요」 · 「실행: …」. 에이전트가 따로 시키지 않아도 `explanation`을 채움.

**아직 확인할 것**
- Claude Desktop이 높이 상한을 보내는지, 「넓게 보기」가 동작하는지
- Gemini CLI · Codex가 보내는 클라이언트 이름 (덮는 화면 제안 대상 판별)
- MCPJam에서 찍힌 `csp-violation`의 원인
