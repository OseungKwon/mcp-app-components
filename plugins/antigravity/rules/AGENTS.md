# MCP App Components — 자동 UI 라우팅 규칙

`agent-ui-runtime_runtime`(또는 `mcp-app-components`) MCP 서버가 연결되어 있을 때 아래 원칙을 따른다.

1. **활성화된 `open_*` 도구 우선 사용**: 현재 대화의 MCP 도구 목록에 사용자 요청과 관련된 `open_*` 도구가 노출되어 있으면, 기본 터미널(`run_command`)이나 긴 텍스트 출력 대신 해당 도구의 스키마를 먼저 확인하고 우선 호출한다.
   - 예: `open_command_reviewer`가 도구 목록에 있으면, 상태를 변경하거나 위험할 수 있는 CLI 명령(`kubectl`, `terraform`, `docker`, `git push --force`, `git reset --hard`, `rm -rf`, `aws`/`gcloud`/`az` 변경, DB DML/DDL 등)을 `run_command`로 바로 실행하지 말고 `open_command_reviewer`로 승인 카드를 먼저 연다.
2. **비활성·삭제 컴포넌트 자동 존중**: 도구 목록에 없는 `open_*` 도구는 호출하거나 찾지 말고 평소대로 처리한다.
3. **선언형 대시보드(`render_ui`)**: 전용 `open_*` 도구가 없더라도 차트·표·Diff·키-값 요약 등 시각화가 유리한 결과는 `render_ui`를 활용할 수 있다.
