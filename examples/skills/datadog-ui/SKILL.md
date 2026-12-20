---
name: datadog-ui
description: Datadog 메트릭, APM 지연 시간, 에러율, 로그, 모니터 상태를 조회한 뒤 agent-ui-runtime의 render_ui 도구로 시각화한다. 사용자가 "datadog 보여줘", "DD 메트릭", "APM 대시보드", "서비스 지연시간/에러율 확인", "datadog ui" 등을 요청할 때 자동으로 사용한다.
---

# Datadog UI (via `agent-ui-runtime` `render_ui`)

이 스킬은 별도의 프론트엔드/TUI 빌드 없이 `agent-ui-runtime`의 범용 선언형 UI 도구(`render_ui`)를 호출하여
Antigravity GUI와 단일 터미널 24-bit TrueColor 오버레이(및 유니코드 카드)에 동일한 Datadog 대시보드를 띄운다.

## 절차

1. **데이터 수집**:
   - 연결된 Datadog MCP 도구, `curl`, 또는 Datadog CLI로 대상 서비스의 메트릭(P99/P95/P50 latency, error rate, throughput), 느린 엔드포인트, 최근 에러 로그를 수집한다.
   - 실제 연동 전 목업/테스트 요청이면 현실적인 시계열 샘플 데이터로 구성해도 된다.
2. **블록 조립 및 `render_ui` 호출**:
   - `agent-ui-runtime`의 `render_ui` 도구를 아래 구조로 호출한다.
   - 차트(`chart`), 핵심 지표(`kv`), 엔드포인트 표(`table`), 최근 로그(`code` with `language: "log"`)를 조합한다.

```json
{
  "title": "Datadog · <service-name> APM",
  "subtitle": "last 1h · <env>",
  "status": "warn",
  "tags": [
    { "label": "datadog", "tone": "purple" },
    { "label": "<env>", "tone": "amber" }
  ],
  "meta": [
    { "key": "Service", "value": "<service-name>" },
    { "key": "Monitor", "value": "<triggered-monitor-or-ok>" }
  ],
  "blocks": [
    {
      "type": "chart",
      "title": "apm/latency_ms (p99 / p95 / p50)",
      "unit": "ms",
      "series": [
        { "label": "p99", "color": "red", "values": [185, 210, 312, 420, 342] },
        { "label": "p95", "color": "amber", "values": [120, 134, 188, 224, 188] },
        { "label": "p50", "color": "green", "values": [42, 45, 52, 58, 49] }
      ]
    },
    {
      "type": "kv",
      "title": "SLI Summary",
      "items": [
        { "key": "Error Rate", "value": "2.41%", "tone": "error" },
        { "key": "Throughput", "value": "1,420 req/s", "tone": "ok" }
      ]
    },
    {
      "type": "table",
      "title": "Top Slow Endpoints",
      "columns": ["Endpoint", "P99", "Err%", "RPM"],
      "rows": [
        ["POST /v1/checkout/confirm", "420ms", "3.8%", "410"]
      ]
    },
    {
      "type": "code",
      "title": "Recent Error Logs",
      "language": "log",
      "content": "14:18:02 ERROR [checkout-api] PG pool exhausted after 150ms"
    }
  ]
}
```

3. **응답 정리**:
   - `render_ui`가 UI를 띄운 뒤, 사용자에게는 핵심 이상 징후와 다음 액션 1~2가지만 짧게 요약한다.
