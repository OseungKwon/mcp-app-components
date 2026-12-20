---
name: agent-ui-runtime
description: MCP Apps GUI, 터미널 TUI 오버레이, 유니코드 카드 폴백을 통해 cURL Viewer, AWS 변경 승인 카드, 선언형 UI(render_ui)를 렌더링합니다.
---

# Agent UI Runtime Skill

- HTTP/cURL 요청을 시각화하거나 실행할 때는 `open_curl_viewer` 도구를 사용하세요.
  - 상태 변경 요청(POST/PUT/PATCH/DELETE)과 사설망/localhost 접근은 항상 사용자 명시적 승인 카드를 거쳐 실행됩니다.
- AWS 리소스 수정/삭제 전에는 `open_aws_cli_reviewer` 도구로 원문·사이드이펙트·롤백·비용 승인 카드를 띄우세요.
- 대시보드·차트·로그·테이블 등 읽기 전용 시각화가 필요할 때는 `render_ui` 도구를 사용하세요.
- 사용자가 UI에서 수정·승인·취소한 최신 상태는 `get_ui_session_state`로 조회하세요.
