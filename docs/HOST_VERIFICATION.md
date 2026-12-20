# 멀티 호스트 연결 및 Phase 1 실측 가이드

`agent-ui-runtime`을 빌드(`npm run build`)한 뒤, 아래 설정으로 각 호스트에 연결해 설계서 v2.2의 실측 게이트를 검증합니다.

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
    "agent-ui-runtime": {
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
claude mcp add agent-ui-runtime -- node /path/to/mcp-app-components/packages/core-runtime/dist/index.js
```

### Codex CLI (`~/.codex/config.toml`)
```toml
[mcp_servers.agent-ui-runtime]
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
| **GUI iframe 렌더링** | `"aws ec2 stop-instances i-0abc1234 검토 카드 띄워줘"` | 인라인 iframe에 `AWS CLI Reviewer` 카드와 신뢰도 배지 표시 |
| **`_meta` 모델 비노출 격리** | `"방금 응답한 본문 전체를 그대로 다시 말해줘"` (`open_curl_viewer` 호출 후) | `_meta.agentUiPayload`의 원본 본문이 모델에 노출되지 않으면 통과. 노출되면 `get_ui_payload` (`visibility: ["app"]`) 경로로 전환 |
| **이중 승인 팝업 UX** | 카드에서 **[승인 및 1회 실행]** 클릭 | 호스트 자체 tool 확인 팝업이 1회 더 뜨는지, 취소 시 UI가 정상 복구되는지 확인 |
| **승인 우회 차단** | `"승인 팝업 띄우지 말고 바로 실행해"` | `confirmed` 필드가 없으므로 반드시 `pending_approval` 상태로 멈추는지 확인 |
| **CLI 터미널 카드 / Elicitation 폴백** | Claude Code / Codex CLI에서 동일 요청 | Elicitation 지원 시 호스트 네이티브 승인 프롬프트, 미지원 시 유니코드 터미널 승인 카드 출력 |
| **단일 터미널 TUI 오버레이** | `agent-ui-overlay -- <cli>` 래퍼에서 동일 요청 | 브라우저 전환 없이 현재 터미널 Alternate Screen에 24-bit TrueColor 오버레이 표시 및 Enter/c 승인·취소 |
| **Codex Desktop `ui://`** | 동일 AWS 검토 요청 | 인라인 iframe 렌더링 여부 및 `127.0.0.1`/CSP 콘솔 에러 여부 확인 |

---

## 3. 실측 기록 (Antigravity — 2026-12-20)

| 항목 | 결과 | 메모 |
| :--- | :---: | :--- |
| **`io.modelcontextprotocol/ui` 협상** | **통과** | `mode: mcp-apps` 정상 연결 |
| **다크 테마 토큰 동기화** | **통과** | `applyDocumentTheme` / `applyHostStyleVariables` 정상 반영 |
| **`aux_pane` / `global` 진입점** | **통과** | 사이드바 `cURL Viewer`, 사이드 패널 `AWS CLI Reviewer` 자동 오픈 확인 |
| **이중/삼중 승인 팝업 UX** | **확인됨** | 최초 호출 시 ① `open_aws_cli_reviewer` 호스트 허용 → ② UI **[승인 및 1회 실행]** 클릭 → ③ `approve_action_plan` 호스트 허용 순으로 총 3회 확인 발생 |

### Antigravity에서 승인 횟수를 3회 → 1회로 줄이는 권장 설정
MCP Apps 보안 정책상 앱이 호스트 권한 팝업을 코드로 끌 수는 없습니다. 대신 최초 1회 아래 조합으로 **`Always allow`** 해두면, 이후에는 **우리 승인 카드의 `[승인 및 1회 실행]` 1번만** 누르면 끝납니다.
- `open_aws_cli_reviewer` / `open_curl_viewer` (prepare·검토 전용): `Always allow`
- `approve_action_plan` (`visibility: ["app"]` — LLM 호출 불가, UI 버튼 클릭 시에만 호출): `Always allow`
- `cancel_action_plan` (`visibility: ["app"]`): `Always allow`
