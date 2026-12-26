# Changelog

이 프로젝트의 주요 변경 사항을 버전별로 기록합니다.

## [0.2.1] - 2026-12-26

### 수정
- MCP 카드 스킬의 터미널 출력과 매니페스트 안내 보완

## [0.2.0] - 2026-12-23

### 추가
- 다국어(en/ko) 지원 · 대시보드 그리드 개선 · README 미리보기 추가 (#6)

### 기타
- PR 템플릿 · CI · 커밋 메시지 검증 훅 추가
- CHANGELOG 자동 생성 및 GitHub Release 노트 연동 추가

## [0.1.7] - 2026-12-23

### 추가
- `command_review` 작업 제목·의도(`title`·`reason`)를 승인 카드 요약(`summary`)으로 넘겨, 호스트 어디서 잘려도 제목·의도 → 영향 대상·롤백 → 명령 원문 순으로 표시 (#5)

### 수정
- 승인 화면 맨 앞에 오는 `summary`(제목·설명·서버 확인)에도 `commandPreview`·`details`와 같은 vault 시크릿 마스킹 적용 (#5)

### 기타
- 태그(`v*`) 기반 npm · 공식 MCP Registry · GitHub Release 자동 배포 워크플로와 `npm run release` 스크립트 추가

## [0.1.6] - 2026-12-22

### 추가
- Antigravity 플러그인 1줄 설치 명령(`npx -y mcp-app-components@latest install antigravity`) 추가

### 기타
- README에 공식 MCP Registry 및 호스트별(Antigravity · Claude Code · Codex) 설치·사용법 정리
- `npx` 배포 매니페스트와 문서에 `@latest` 태그 명시

## [0.1.5] - 2026-12-22

### 수정
- GUI 호스트에서 `command_review`가 터미널 박스 텍스트를 중복 반환하던 문제 수정 (`mode === 'llm-compact'` 시 한 줄 요약만 반환)

## [0.1.2] - 2026-12-21

### 수정
- CLI 진입점을 `cli.ts`로 분리해 기동 시 미사용 `network-guard`(`undici`) 로딩으로 인한 `ERR_MODULE_NOT_FOUND` 해결

### UI/UX
- 터미널 승인 프롬프트의 중복 박스선·호스트 전용 문구(`ctrl+o`, `Accept`/`Decline`) 제거
- `renderUiDocumentCard` 제목을 `###`/`####` 대신 굵은 글씨(`**...**`)로 정리

## [0.1.0] - 2026-12-21

### 추가
- `npx -y mcp-app-components` CLI 진입점 및 npm/MCP Registry/Claude Code/Gemini CLI 배포 매니페스트 추가
- 대화 안 컴포넌트 생성·수정(`save_component`), 켜기·끄기·삭제(`change_component`), 즉시 실행(`run_component`) 지원 (#4)
- 저장소 밖 무빌드 컴포넌트(`~/.mcp-app-components/components`, `MCP_APP_COMPONENTS_PATH`) 및 `universal-view` 지원 (#4)
- 터미널 카드를 하이브리드 마크다운 + Braille 차트 형식으로 고도화 (단색 유니코드 기호 사용)
- 읽기 전용 UI 도구(`view`, `settings`, `ui_state`, `get_ui_payload`, presenter 컴포넌트)에 MCP `readOnlyHint: true` annotations 추가

### 수정
- `save_component` 예약 코어 컴포넌트 ID 보호, 승인 후 `toolName`/`uiEntryPath` 재검증 및 롤백 시 캐시 무효화
- `manage-components.mjs`가 `config.json`의 기존 필드를 덮어쓰지 않고 병합하도록 수정

### 개선
- 코어 서버에서 셸 종속 `terminal_overlay` 자동 설정 도구 및 팝업 제거
