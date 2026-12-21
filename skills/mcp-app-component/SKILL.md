---
name: mcp-app-component
description: "에이전트용 인터랙티브 UI 컴포넌트를 조회·설계·추가·수정하고 바로 쓸 수 있게 빌드합니다. '컴포넌트 추가해줘', '새 뷰어 만들어줘', '어떤 UI 컴포넌트가 있어?' 같은 요청 시 사용합니다."
---

# MCP App Components — 컴포넌트 탐색 · 시안 비교 · 추가 가이드

## 프로젝트 위치
- 루트 경로: 이 스킬이 들어 있는 `mcp-app-components` 저장소의 루트 (GitHub: `OseungKwon/mcp-app-components`). 아래 명령은 모두 저장소 루트에서 실행한다.
- 참고 문서: `docs/DESIGN_GUIDE.md` (필수 — shadcn/ui 기반 디자인 규칙), `docs/CUSTOM_COMPONENT_GUIDE.md`, `docs/SKILL_INTEGRATION.md`

## 절차

### 1. 기존 목록 확인 및 프리셋 활성화 (재사용 우선)
새 컴포넌트를 바로 만들기 전에 현재 활성화된 컴포넌트와 선택 가능한 내장 프리셋을 먼저 확인한다.
- 사용자가 "어떤 컴포넌트가 있어?", "프리셋 프리뷰 보여줘", "설정 열어줘"라고 물으면 먼저 `settings` 도구를 호출해 GUI/터미널에서 목록과 프리뷰를 직접 보고 활성/비활성·수정·삭제할 수 있게 한다.
- CLI로 확인해야 할 때는 아래 명령을 실행한다:
```bash
cd <mcp-app-components 저장소 루트>
npm run list:components
```
- 기본 실행 시에는 범용 도구(`view`, `settings`, `ui_state`)만 활성화되어 있으며, 내장 프리셋(`command-reviewer`)은 Opt-in으로 필요할 때 추가한다.
- 원하는 기능이 내장 프리셋(`available`)에 이미 있으면 새로 만들지 말고 Component Manager에서 활성화하거나 아래 명령으로 즉시 활성화한다(`~/.mcp-app-components/config.json` 갱신 + 핫 리로드):
```bash
npm run add:component -- <preset-id>
# 비활성화: npm run remove:component -- <preset-id>
```
- 기존 `view` 블록 8종(`chart`, `kv`, `table`, `code`, `diff`, `callout`, `actions`, `form`)으로 충분히 해결할 수 있으면 커스텀 컴포넌트 없이 `view` 재사용을 먼저 제안한다.

### 2. 시안 2~3안 제시 및 방식 확정 (모호하거나 복잡한 요구사항일 때)
요구사항이 열려 있거나 한 번에 레이아웃·인터랙션을 단정하기 어려운 경우, 바로 `create:component`를 실행하지 않고 **2~3개 안을 비교 제시**한다.
- **안 A (`view` 즉석 시각화)**: 빌드 없이 블록 조합만으로 즉시 시각화
- **안 B (`--mode presenter`)**: 타 MCP/CLI 데이터를 받아 전용 React UI(필터·정렬·행 선택 등)로 시각화하고 `submit_ui_action`으로 결과 반환
- **안 C (`--mode executor`)**: 직접 API/CLI/SDK 실행 + 2단계 승인 게이트(`prepare`/`execute`, diff/rollback/cost 리뷰, 시크릿 격리) 적용
- 레이아웃을 눈으로 보고 고르는 편이 나은 경우, `view` 도구로 샘플 데이터를 넣은 **프로토타입 미리보기**를 먼저 띄운 뒤 사용자가 확정한 안으로 진행한다.
- 사용자가 이미 스펙·모드·레이아웃을 명확히 지정했다면 이 단계를 짧게 확인하거나 생략하고 바로 3단계로 넘어간다.

### 3. 대화 안에서 만들기 (기본)
**사용자에게 npm 명령을 안내하지 않는다.** 사용자는 에이전트 앱 · 터미널을 벗어나지 않아야 한다. `save_component` 도구에 `id`와 `manifest.ts` 전체 소스를 넘긴다.
- 소스 형식: import 없이 `export default ({ z, defineComponent, runCommand }: any) => defineComponent({ id, title, description, inputSchema, prepare?, execute?, toUiDocument })`.
- `toUiDocument(ctx)`의 인자는 ctx다. presenter는 `ctx.uiPayload`가 파싱된 입력, executor는 `execute`가 돌려준 `uiPayload`다.
- presenter면 `sampleInput`을 함께 넘겨 설치 직후 미리보기를 보여 준다.
- `save_component`에는 `explanation`(쉬운 말 2~3문장: 무엇을 보여 주는지, 명령 실행 · 인터넷 접속 · 파일 쓰기 · 환경 변수 읽기를 하는지)을 같이 보낸다. 승인 화면에 AI 설명으로 뜨고, 서버가 코드와 맞춰 보고 다르면 경고한다.
- 사용자가 승인 화면(GUI 승인 바 · 터미널 Elicitation · TUI 오버레이)에서 소스를 확인하고 승인하면 저장 · 켜기 · 도구 목록 갱신이 끝난다. 거절되면 그대로 끝내고 무엇을 바꿀지 묻는다.
- 오류가 돌아오면(문법 · import · id 불일치 · 로드 실패) 메시지대로 고쳐 다시 호출한다. 로드에 실패한 설치는 서버가 자동으로 되돌린다.
- 고칠 때는 같은 `id`로 전체 소스를 다시 보낸다. 승인 화면에 바뀐 부분이 표시된다.
- 새 도구가 도구 목록에 바로 보이지 않으면 `run_component`(`componentId`, `input`)로 실행한다.
- 사용자가 끄기 · 켜기 · 지우기를 요청하면 `change_component`(`id`, `action`)를 쓴다. id는 도구 이름이 아니라 컴포넌트 id다(`release_check` → `release-check`). 지운 카드를 되살릴 때는 결과에 나온 백업 폴더의 `manifest.ts`를 읽어 `save_component`로 다시 보낸다.
- 사용자가 터미널 덮는 화면을 켜거나 끄고 싶다고 하면 `terminal_overlay`(`action`, `commands`)를 쓴다. 결과에 `terminalCard`가 있으면 사용자는 도구 결과를 못 보니 답에 그대로 보여 준다.
- 승인할 화면이 없는 호스트(GUI · Elicitation · TUI 오버레이 모두 없음)에서는 설치할 수 없다. 이때는 Claude Code · Claude Desktop · Antigravity App처럼 승인 화면이 있는 호스트를 안내한다.

### 3-1. 저장소 개발자용 스캐폴딩 (보조)
이 저장소 자체를 개발하거나 팀 공유 폴더에 파일로 만들어 둘 때만 쓴다.
```bash
cd <mcp-app-components 저장소 루트>
npm run create:component -- <kebab-case-id> --title "<표시 이름>" [--mode presenter|executor] --user
npm run add:component -- <kebab-case-id>
```
- `~/.mcp-app-components/components/<id>/manifest.ts` 한 파일이 생성된다. 런타임 kit(`z`, `defineComponent`, `runCommand`)만 쓰므로 빌드 · `node_modules`가 필요 없고, 화면은 `toUiDocument` 블록을 universal-view · TUI · 터미널 카드가 같은 모양으로 그린다 (`docs/EXTERNAL_COMPONENTS.md`).
- 팀이 함께 쓸 폴더에 만들 때는 `--user` 대신 `--dir <폴더>`를 쓰고, MCP 서버 env에 `MCP_APP_COMPONENTS_PATH`로 그 폴더를 추가한다.
- 블록으로 표현하기 어려운 전용 React UI가 꼭 필요할 때만 `--user` 없이 실행해 `packages/components/<id>/`에 보일러플레이트를 만들고, 아래 4단계의 `view/App.tsx`를 구현한 뒤 빌드한다.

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
cd <mcp-app-components 저장소 루트>
npm run build && npm run typecheck && npm test
```

### 6. 완료 안내
- 생성된 도구명(`<id_with_underscores>` (manifest에 `toolName`을 지정했으면 그 이름))과 테스트용 샘플 호출 프롬프트를 안내한다.
- `core-runtime`의 핫-리로드(`fs.watch` + `sendToolListChanged`)가 빌드 완료 시 새 도구를 자동 등록·알림한다. (호스트가 `tools/list_changed` 실시간 갱신을 지원하지 않는 경우에만 MCP 서버 재연결 안내)
