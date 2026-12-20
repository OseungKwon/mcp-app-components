# Skill + `render_ui` 연동 가이드

`agent-ui-runtime`은 두 계층으로 확장된다.

| 용도 | 방식 | 코드/빌드/재시작 필요 여부 |
| --- | --- | --- |
| 대시보드·조회·모니터링·로그·Diff (Datadog, K8s, DB, Sentry 등) | **선언형 `render_ui` + `SKILL.md`** | **불필요** (`SKILL.md` 1개만 추가) |
| 파괴적 실행·시크릿 마스킹·2-Stage 승인 게이트 (AWS CLI, cURL 등) | **전용 컴포넌트 (`packages/components/*`)** | 필요 (보안 경계 보장) |

## 지원하는 `render_ui` 블록 8종

`render_ui`에 아래 블록을 조합해 넘기면 **Antigravity GUI(React)**, **단일 터미널 24-bit TrueColor TUI 오버레이**, **유니코드 터미널 카드** 3곳에 자동으로 동일하게 렌더링된다.

1. `chart`: 멀티 시리즈 시계열 차트 (GUI: SVG 라인 차트, TUI: 2×4 Braille 점자 차트, 카드: 스파크라인)
2. `kv`: 키-값 요약 그리드 (`tone`: `ok | warn | error | info | muted`, `masked: true` 지원)
3. `table`: 컬럼/행 테이블
4. `code`: JSON 트리/구문 강조, 로그 레벨(`ERROR`/`WARN`/`INFO`) 색상 강조
5. `diff`: `+`/`-` 변경 미리보기
6. `callout`: 상태 배지(`ok | warn | error | info`) 포함 경고/안내 배너
7. `actions`: 클릭 시 `submit_ui_action`으로 구조화된 액션 payload를 세션·모델에 반환하는 버튼 그룹
8. `form`: `text` / `textarea` / `select` / `checkbox` 입력 폼 (제출 시 `submit_ui_action`으로 에이전트/타 도구 체이닝)

## 새 UI를 스킬로 추가하는 방법

`~/.agents/skills/<your-skill>/SKILL.md`에 프론트매터(`name`, `description`)와 함께:
1. 어떤 데이터 소스(MCP/CLI/API)에서 값을 읽을지
2. 그 결과를 `agent-ui-runtime`의 `render_ui` 블록으로 어떻게 매핑할지

만 적어두면 사용자가 해당 키워드(예: "Datadog 보여줘")를 말할 때 에이전트가 자동으로 스킬을 트리거하고 `render_ui`를 호출한다.

예시는 [`examples/skills/datadog-ui/SKILL.md`](../examples/skills/datadog-ui/SKILL.md)를 참고한다.
