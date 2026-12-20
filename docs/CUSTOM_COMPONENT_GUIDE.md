# 커스텀 컴포넌트 추가 및 타 도구 연동 가이드

`agent-ui-runtime`은 단일 MCP 서버 아래에 커스텀 UI 컴포넌트를 손쉽게 추가하고, 다른 MCP/CLI/스킬과 데이터를 주고받으며 체이닝할 수 있도록 설계되어 있습니다.

## 1. 1초 만에 컴포넌트 생성

```bash
# Presenter 모드 (기본: 다른 MCP/CLI 데이터를 받아 시각화하고 사용자 선택을 반환)
npm run create:component -- issue-picker --title "Issue Picker"

# Executor 모드 (직접 API/SDK 실행 + 2단계 승인 게이트 포함)
npm run create:component -- k8s-scaler --title "K8s Scaler" --mode executor
```

생성 후에는 **`manifest.ts`**와 **`view/App.tsx`** 두 파일만 원하는 대로 수정하고 빌드하면 자동 등록됩니다.

```bash
npm run build
```

---

## 2. AI 협업 전제 설계 원칙 (Agent-First UI)

커스텀 컴포넌트는 독립 웹 앱이 아니라 **AI 에이전트와 채팅하면서 함께 쓰는 보조 인터페이스**입니다.

- **수동 입력 폼 지양**: 명령어, 제목, 사유, Diff 등 에이전트가 채워줄 수 있는 값을 사용자가 직접 타이핑하는 폼은 만들지 않습니다.
- **검토 · 선택 · 승인 중심**: 에이전트가 넘긴 데이터를 시각적으로 검토·필터링·선택·승인하고, 결과를 `syncContext` + `sendMessage`(즉시 채팅 턴 실행) 또는 `submitAction`으로 에이전트에 자동 전달합니다.
- **빈 상태는 가볍게**: 사용자가 패널을 직접 열었을 때는 입력 폼 대신 채팅 사용 예시 안내(`.ui-empty`)와 필요 시 1클릭 체험 버튼 정도만 둡니다.

---

## 3. 다른 MCP/도구와 연동하는 패턴 (Data-In → UI → Action-Out)

1. **Data-In (타 도구 결과 주입)**:
   - 에이전트가 Jira / GitHub / Datadog / DB MCP 등에서 데이터를 조회한 뒤 `open_<component_id>` 도구로 전달합니다.
   - `manifest.ts`에서 `prepare`와 `execute`를 생략하면 **Presenter 모드**로 동작해 입력 데이터가 `uiPayload`로 그대로 전달됩니다.
2. **Action-Out (UI 선택/입력 결과 회수)**:
   - `view/App.tsx`에서 `useAgentUiBridge`의 `submitAction(actionId, payload, note)`를 호출합니다.
   - 런타임의 `submit_ui_action` 도구가 해당 결과를 `SessionStore.lastAction`에 기록하고 모델 컨텍스트에 구조화된 JSON으로 동기화합니다.
   - 에이전트는 동기화된 컨텍스트 또는 `get_ui_session_state`로 `lastAction`을 읽어 다음 MCP 도구(예: PR 생성, 이슈 업데이트, 배포 실행)로 자연스럽게 이어갑니다.

---

## 4. GUI + 24-bit TUI 오버레이 + 터미널 카드 동시 지원

`manifest.ts`에 `toUiDocument` 훅만 구현해 두면 `tui-overlay` 코드를 수정하지 않고도 3가지 환경이 자동 지원됩니다.

```ts
toUiDocument: (ctx) => ({
  title: 'Issue Picker',
  status: 'info',
  blocks: [
    {
      type: 'table',
      title: 'Backlog',
      columns: ['ID', 'Title'],
      rows: items.map((it) => [it.id, it.label]),
    },
  ],
}),
```
