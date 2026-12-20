---
name: mcp-app-component
description: "mcp-app-components에 새로운 커스텀 UI 컴포넌트를 추가·수정·연동하고 빌드 및 테스트까지 완료하는 스킬. 사용자가 '컴포넌트 추가해줘', '커스텀 UI 컴포넌트 만들어줘', '새 뷰어 추가', '어떤 UI 컴포넌트가 있어?' 등 컴포넌트 목록 조회·시안 설계·생성/수정을 요청하면 즉시 트리거한다."
---

# MCP App Components — 컴포넌트 탐색 · 시안 비교 · 추가 가이드

## 프로젝트 위치
- 루트 경로: `/Users/oseungkwon/.gemini/antigravity/scratch/agent-ui-runtime` (GitHub: `OseungKwon/mcp-app-components`)
- 참고 문서: `docs/DESIGN_GUIDE.md` (필수 — shadcn/ui 기반 디자인 규칙), `docs/CUSTOM_COMPONENT_GUIDE.md`, `docs/SKILL_INTEGRATION.md`

## 절차

### 1. 기존 목록 확인 및 프리셋 활성화 (재사용 우선)
새 컴포넌트를 바로 만들기 전에 현재 활성화된 컴포넌트와 선택 가능한 내장 프리셋을 먼저 확인한다.
- 사용자가 "어떤 컴포넌트가 있어?", "프리셋 프리뷰 보여줘", "컴포넌트 관리 열어줘"라고 물으면 먼저 `open_component_manager` 도구를 호출해 GUI/터미널에서 목록과 프리뷰를 직접 보고 활성/비활성·수정·삭제할 수 있게 한다.
- CLI로 확인해야 할 때는 아래 명령을 실행한다:
```bash
cd /Users/oseungkwon/.gemini/antigravity/scratch/agent-ui-runtime
npm run list:components
```
- 기본 실행 시에는 범용 도구(`render_ui`, `open_component_manager`, `get_ui_session_state`)만 활성화되어 있으며, 내장 프리셋(`command-reviewer`)은 Opt-in으로 필요할 때 추가한다.
- 원하는 기능이 내장 프리셋(`available`)에 이미 있으면 새로 만들지 말고 Component Manager에서 활성화하거나 아래 명령으로 즉시 활성화한다(`mcp-app-components.json` 갱신 + 핫 리로드):
```bash
npm run add:component -- <preset-id>
# 비활성화: npm run remove:component -- <preset-id>
```
- 기존 `render_ui` 블록 8종(`chart`, `kv`, `table`, `code`, `diff`, `callout`, `actions`, `form`)으로 충분히 해결할 수 있으면 커스텀 컴포넌트 없이 `render_ui` 재사용을 먼저 제안한다.

### 2. 시안 2~3안 제시 및 방식 확정 (모호하거나 복잡한 요구사항일 때)
요구사항이 열려 있거나 한 번에 레이아웃·인터랙션을 단정하기 어려운 경우, 바로 `create:component`를 실행하지 않고 **2~3개 안을 비교 제시**한다.
- **안 A (선언형 `render_ui`)**: 빌드 없이 블록 조합만으로 즉시 시각화
- **안 B (`--mode presenter`)**: 타 MCP/CLI 데이터를 받아 전용 React UI(필터·정렬·행 선택 등)로 시각화하고 `submit_ui_action`으로 결과 반환
- **안 C (`--mode executor`)**: 직접 API/CLI/SDK 실행 + 2단계 승인 게이트(`prepare`/`execute`, diff/rollback/cost 리뷰, 시크릿 격리) 적용
- 레이아웃을 눈으로 보고 고르는 편이 나은 경우, `render_ui` 도구로 샘플 데이터를 넣은 **프로토타입 미리보기**를 먼저 띄운 뒤 사용자가 확정한 안으로 진행한다.
- 사용자가 이미 스펙·모드·레이아웃을 명확히 지정했다면 이 단계를 짧게 확인하거나 생략하고 바로 3단계로 넘어간다.

### 3. 스캐폴딩 생성
```bash
cd /Users/oseungkwon/.gemini/antigravity/scratch/agent-ui-runtime
npm run create:component -- <kebab-case-id> --title "<표시 이름>" [--mode presenter|executor]
```
- `packages/components/<id>/` 하위에 보일러플레이트가 생성되며, 빌드 시 `core-runtime`이 디스크에서 동적으로 스캔해 자동 등록한다.

### 4. 핵심 파일 2개 구현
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

### 5. 빌드 · 타입체크 · 테스트 검증
```bash
cd /Users/oseungkwon/.gemini/antigravity/scratch/agent-ui-runtime
npm run build && npm run typecheck && npm test
```

### 6. 완료 안내
- 생성된 도구명(`open_<id_with_underscores>`)과 테스트용 샘플 호출 프롬프트를 안내한다.
- `core-runtime`의 핫-리로드(`fs.watch` + `sendToolListChanged`)가 빌드 완료 시 새 도구를 자동 등록·알림한다. (호스트가 `tools/list_changed` 실시간 갱신을 지원하지 않는 경우에만 MCP 서버 재연결 안내)
