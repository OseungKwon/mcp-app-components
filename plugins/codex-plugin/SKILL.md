---
name: mcp-app-components
description: MCP Apps GUI, 터미널 TUI 오버레이, 유니코드 카드 폴백을 통해 명령 승인 카드(command_review)와 선언형 UI(view)를 렌더링합니다.
---

# MCP App Components Skill

- 상태를 바꾸거나 위험할 수 있는 셸 · CLI 명령(`kubectl`, `terraform`, `aws`, `git push --force`, `rm -rf` 등)은 `command_review` 도구가 활성화돼 있으면 바로 실행하지 말고 승인 카드를 먼저 띄우세요.
  - 승인은 사용자가 UI 버튼, TUI 오버레이, 또는 호스트의 Elicitation 프롬프트에서만 할 수 있습니다. 모델이 `approve_action_plan`을 직접 호출하면 거부됩니다.
- 대시보드 · 차트 · 로그 · 테이블 등 시각화가 필요할 때는 `view` 도구를 사용하세요.
- 컴포넌트 목록 확인 · 켜기 · 끄기는 `settings` 도구로 하세요.
- 사용자가 UI에서 선택 · 승인 · 취소한 최신 상태는 `ui_state`로 조회하세요.
