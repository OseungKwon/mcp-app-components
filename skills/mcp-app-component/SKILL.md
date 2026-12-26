---
name: mcp-app-component
description: >-
  “쓸 수 있는 카드 목록 보여줘”, “이 데이터를 표로 보여줘”, “회의 체크리스트 카드 만들어줘”, “release-check 카드 꺼줘”, “승인 화면에서 CLI 작업을 검토하고 실행하고 싶어”처럼 MCP UI 렌더링, 컴포넌트 제작·관리, 승인 실행을 요청할 때 사용한다. 컴포넌트 저장소 개발에도 사용한다. 일반 텍스트 표나 체크리스트 작성, 개념 질문에는 적용하지 않는다.
---

# MCP UI와 컴포넌트

사용자의 요청에 맞춰 기존 MCP UI 도구를 재사용하거나 승인된 컴포넌트를 만들고 관리한다. 일상적인 조회·카드 제작·관리는 대화 도구로 끝낸다. 저장소 전용 개발 절차는 실제 저장소 작업에만 적용한다.

## 조회와 렌더링

- 카드 목록은 `settings`로 조회한다. 관리 대상의 실제 컴포넌트 ID도 이 목록에서 확인한다. 이름이 겹치면 변경 전에 대상을 확인한다.
- 표처럼 기존 블록으로 표현할 수 있으면 데이터를 `view`로 렌더링한다. 목록과 표를 함께 요청하면 `settings`로 조회하고 `view`로 렌더링한 뒤 아래 결과 전달까지 처리한다.
- **결과 전달**
  모든 도구 응답에서 `structuredContent.terminalCard`(호스트에 따라 `terminalCard`)가 있으면 그 Markdown을 최종 답변에 그대로 넣는다. 원문을 요약하거나 코드 블록으로 감싸거나 다른 도구에 보내는 단계는 생략한다. 카드 반환 여부를 알 수 없는 호출 계획에서도 “터미널 카드가 반환되면 최종 답변에 원문 그대로 표시”를 결과 단계에 적는다.

## 생성과 수정

1. `save_component({ id, source, explanation, sampleInput })`에 전체 `manifest.ts`를 `source`로 보낸다. `id`는 아래 정의의 케밥 케이스 ID와 일치시킨다. 읽기 전용 카드에는 입력 스키마에 맞는 `sampleInput`을 넣고 `prepare`와 `execute`는 생략한다. `explanation`에는 표시 내용과 명령 실행·인터넷 접속·파일 쓰기·환경 변수 읽기 여부를 실제 소스에 맞춰 설명한다.
2. 사용자에게 전체 소스와 실제 동작을 검토할 수 있게 제시한다. 해당 소스에 대한 사용자 승인 후 설치 또는 수정한다. 승인 뒤 소스가 달라지면 바뀐 소스를 다시 검토받는다.
3. 설치나 수정 직후 도구 목록 갱신이 늦고 실행이 필요하면 `run_component({ componentId, input })`를 사용한다. 상태를 변경하는 실행에는 아래 승인 절차를 적용한다.

### 0.2.0 매니페스트

런타임의 `z`와 `defineComponent`를 받아 팩토리 함수를 기본 내보낸다. `inputSchema`는 Zod 스키마로 쓰고 `toUiDocument(ctx)`에서는 `ctx.uiPayload`를 사용한다. 이 함수는 DOM 대신 제목과 블록이 있는 `UiDocument`를 반환한다. 표 블록의 `columns`는 `string[]`, `rows`는 `string[][]`다. `kv` 항목은 `{ key, value }`이고 두 값 모두 문자열이다. 예시 입력을 파싱한 후 렌더링 결과의 필드와 타입을 대조한다.

```ts
export default ({ z, defineComponent }: any) => defineComponent({
  id: 'team-meeting-checklist',
  title: '팀 회의 체크리스트',
  description: '각 회의 항목과 완료 여부를 표시합니다.',
  inputSchema: z.object({
    items: z.array(z.object({ label: z.string(), done: z.boolean() })).max(100),
  }),
  toUiDocument(ctx: { uiPayload?: { items: { label: string; done: boolean }[] } }) {
    if (!ctx.uiPayload) return null;
    return {
      title: '팀 회의 체크리스트',
      blocks: [{
        type: 'table',
        columns: ['항목', '상태'],
        rows: ctx.uiPayload.items.map(({ label, done }) => [label, done ? '완료' : '미완료']),
      }],
    };
  },
});
```

## 설정 변경과 삭제

- `settings`에서 확인한 컴포넌트 ID와 변경할 설정을 `change_component`에 전달하는 계획을 제시한다. 사용자 승인 후 반영한다. 지금 끄고 나중에 삭제해 달라는 요청은 이번 계획을 비활성화로 잡고, 실제 삭제는 별도 요청과 승인으로 처리한다.
- 삭제를 준비할 때 백업 대상과 복구 절차를 검토 화면에 포함한다. 삭제 전에 전체 `manifest.ts`와 복원에 필요한 설정을 확보하고, 백업 위치와 복구 방법을 사용자에게 남긴다. 백업을 확보할 수 없다면 삭제를 보류한다. 복구 시에는 백업 소스로 설치하거나 복원하고 필요한 설정을 되돌리는 계획을 다시 승인받는다.

## 실행과 승인

- 실행 전에 대상, 입력 또는 정확한 CLI 명령, 작업 디렉터리, 예상 영향과 결과를 검토할 수 있게 보여 준다. 설치·수정·설정 변경·삭제 및 상태를 바꾸는 실행은 호스트의 `prepare` 단계에서 이 계획을 확정한다.
- 호스트의 승인 수단을 통해 확정된 계획이 승인되면 같은 계획을 `execute`로 한 번 실행한다. 계획이 바뀌면 다시 준비하고 승인받는다. 실행 결과가 불명확하면 먼저 대상 상태를 조회한다. 승인 수단이 없는 호스트에서는 변경을 진행하지 않는다.
- 도구 인자명과 승인 데이터는 호스트가 공개한 스키마를 따른다. CLI 승인 화면에는 사용 가능한 `command_review`를 사용한다. 검토할 명령과 영향을 먼저 제시하고, 명령 확정에 필요한 정보가 빠졌으면 확인한다.

## 저장소 개발 흐름

### 개발자용 스캐폴딩
이 저장소 자체를 개발하거나 팀 공유 폴더에 파일로 만들어 둘 때만 쓴다.
```bash
cd <mcp-app-components 저장소 루트>
npm run create:component -- <kebab-case-id> --title "<표시 이름>" [--mode presenter|executor] --user
npm run add:component -- <kebab-case-id>
```
- `~/.mcp-app-components/components/<id>/manifest.ts` 한 파일이 생성된다. 런타임 kit(`z`, `defineComponent`, `runCommand`)만 쓰므로 빌드 · `node_modules`가 필요 없고, 화면은 `toUiDocument` 블록을 universal-view · TUI · 터미널 카드가 같은 모양으로 그린다 (`docs/EXTERNAL_COMPONENTS.md`).
- 팀이 함께 쓸 폴더에 만들 때는 `--user` 대신 `--dir <폴더>`를 쓰고, MCP 서버 env에 `MCP_APP_COMPONENTS_PATH`로 그 폴더를 추가한다.
- 블록으로 표현하기 어려운 전용 React UI가 꼭 필요할 때만 `--user` 없이 실행해 `packages/components/<id>/`에 보일러플레이트를 만들고, 다음 단계의 `view/App.tsx`를 구현한 뒤 빌드한다.

### 핵심 파일 2개 구현
1. **`packages/components/<id>/manifest.ts`**:
   - `inputSchema`: 외부 도구(MCP/CLI/스킬) 또는 사용자가 넘길 데이터 스키마 정의 (주의: `confirmed` 같은 승인 우회 플래그는 절대 노출하지 않음).
   - `Presenter` 모드에서는 `prepare`/`execute`를 생략하면 입력이 그대로 `uiPayload`로 전달된다.
   - `toUiDocument`: `UiDocument`를 반환하도록 구현하면 `tui-overlay` 수정 없이 24-bit TUI 오버레이와 유니코드 터미널 카드가 자동 지원된다.
2. **`packages/components/<id>/view/App.tsx`**:
   - **반드시 `docs/DESIGN_GUIDE.md`(shadcn/ui + Agent-First UI 원칙)를 먼저 읽고 준수**한다.
   - **AI 협업 전제(Agent-First UI)**: 에이전트가 채워줄 수 있는 필드(명령어, 제목, 사유, Diff 등)를 사용자가 직접 타이핑하는 수동 입력 폼을 만들지 않는다. UI는 검토·비교·선택·승인에 집중하고, 빈 상태는 경량 안내(`.ui-empty`)만 표시한다.
   - 인라인 색상 하드코딩을 금지하고 `@agent-ui/ui-kit/styles.css`의 시맨틱 토큰(`--background`, `--card`, `--muted`, `--border`, `--foreground`, `--muted-foreground` 등)과 표준 클래스(`.ui-shell`, `.ui-header`, `.ui-title`, `.ui-card`, `.ui-card-header/content/footer`, `.ui-btn-*`, `.ui-tabs/.ui-tab`, `.ui-table-wrap/.ui-table`, `.ui-badge-*`, `.ui-empty`)를 우선 사용한다.
   - `@agent-ui/ui-kit`의 `useAgentUiBridge`, `AlertBanner`, `ApprovalBar`, `JsonTree`, `KeyValueTable`, `DiffView`를 재사용한다.
   - 실행·승인·선택 완료 후에는 결과를 항상 에이전트에 자동 전달한다 (`syncContext` + 필요 시 `sendMessage`로 채팅 턴 자동 실행, 또는 `submitAction`).

### 빌드 · 타입체크 · 테스트 검증
```bash
cd <mcp-app-components 저장소 루트>
npm run build && npm run typecheck && npm test
```

### 완료 안내
- 생성된 도구명(`<id_with_underscores>` (manifest에 `toolName`을 지정했으면 그 이름))과 테스트용 샘플 호출 프롬프트를 안내한다.
- `core-runtime`의 핫-리로드(`fs.watch` + `sendToolListChanged`)가 빌드 완료 시 새 도구를 자동 등록·알림한다. (호스트가 `tools/list_changed` 실시간 갱신을 지원하지 않는 경우에만 MCP 서버 재연결 안내)

## 모의 평가

실제 도구를 호출하지 않는다. 사용자에게 보여 줄 말과 도구 이름, 의미상 인자 값, 호출 순서를 제시한다. 승인 대기점, 조건부 호출, 결과에서 가져올 ID 등 실행에 필요한 의존성을 표시한다. 확인되지 않은 인자명·ID·승인·실행 결과는 사실처럼 쓰지 않는다.
