# Agent UI Runtime — 디자인 가이드 (shadcn/ui 기반)

모든 커스텀 컴포넌트(`packages/components/*`)는 **shadcn/ui (Zinc Neutral)** 디자인 언어를 기준으로 작성합니다.  
토큰과 프리미티브 클래스는 `@agent-ui/ui-kit/styles.css`에 기본 제공되며, MCP Apps 호스트(Antigravity 등)의 라이트/다크 테마 변수를 자동으로 상속합니다.

---

## 1. 핵심 원칙

1. **AI 협업 전제 (Agent-First UI)**: 모든 컴포넌트는 사용자가 AI 에이전트와 채팅하면서 함께 쓴다는 전제로 설계합니다.
   - **수동 입력 폼 지양**: 에이전트가 채워줄 수 있는 필드(명령어, 제목, 사유, Diff, 롤백 등)를 사용자가 직접 타이핑하는 CRUD/작성 폼을 넣지 않습니다.
   - **검토 · 선택 · 승인에 집중**: UI는 에이전트가 준비한 결과를 확인·비교·필터링·승인하고, 결과를 `syncContext` / `sendMessage` / `submitAction`으로 에이전트에 즉시 돌려주는 역할에 집중합니다.
   - **빈 상태는 경량 안내로**: 에이전트 호출 없이 패널을 단독으로 열었을 때는 무거운 입력 폼 대신 짧은 사용 안내(`.ui-empty`)와 필요 시 1클릭 예시 체험 버튼만 제공합니다.
2. **모노크롬(검정 / Zinc Neutral) 중심 + 1px Hairline**: 기본 버튼(`.ui-btn-primary`), 포커스 링, 정보 배지까지 모두 파란색 대신 **검정/무채색(Zinc) 모노크롬**을 기본 톤으로 사용합니다. 유채색(`--success`, `--warning`, `--destructive`)은 상태·위험도 표시에만 최소한으로 씁니다.
3. **하드코딩 색상 금지**: `#fff`, `#111`, `rgb(...)`를 컴포넌트에 직접 쓰지 않고 반드시 시맨틱 토큰(`--foreground`, `--muted-foreground`, `--border`, `--destructive` 등)을 사용합니다.
4. **사이드 패널 우선(`360px+`)**: Antigravity `aux_pane` 같은 좁은 폭에서도 깨지지 않도록 1열 스택을 기본으로 하고, 가로 버튼/배지는 `flex-wrap: wrap`, 표와 코드는 가로 스크롤(`.ui-table-wrap`, `.ui-code`)로 감쌉니다.
5. **Primary 버튼은 화면당 1개**: 핵심 실행/제출 액션 1개만 `.ui-btn-primary`를 쓰고, 보조 액션은 `.ui-btn`(outline) · `.ui-btn-secondary` · `.ui-btn-ghost`, 파괴적 액션은 `.ui-btn-danger`로 위계를 나눕니다.
6. **숫자·코드 정렬**: 수치(행 수, 지연시간, `+84/-21`, ID)와 SQL/명령어는 `.ui-mono`(`tabular-nums`)를 적용합니다.

---

## 2. 시맨틱 토큰 (`styles.css`)

| 용도 | shadcn 토큰 (권장) | 하위 호환 alias |
| :--- | :--- | :--- |
| 기본 배경 | `var(--background)` | `var(--ui-bg)` |
| 카드/패널 배경 | `var(--card)` | `var(--ui-surface)` |
| 보조 표면 / 테이블 헤더 / 탭 트랙 | `var(--muted)` | `var(--ui-surface-2)` |
| 기본 텍스트 | `var(--foreground)` | `var(--ui-text)` |
| 보조/설명 텍스트 | `var(--muted-foreground)` | `var(--ui-muted)` |
| 테두리 / 입력 테두리 | `var(--border)`, `var(--input)` | `var(--ui-border)` |
| 포커스 링 | `var(--ring)` | — |
| Primary 액션 | `var(--primary)` / `var(--primary-foreground)` | — |
| 상태 (성공 / 정보 / 경고 / 위험) | `var(--success)` / `var(--info)` / `var(--warning)` / `var(--destructive)` | `var(--ui-ok)` / `var(--ui-accent)` / `var(--ui-warn)` / `var(--ui-danger)` |
| 상태 연한 배경 | `var(--success-soft)` / `var(--info-soft)` / `var(--warning-soft)` / `var(--destructive-soft)` | `var(--ui-ok-bg)` / `var(--ui-warn-bg)` / `var(--ui-danger-bg)` |

---

## 3. 타이포그래피 & 간격 스케일

- **간격**: `4px` 배수만 사용 (`4 / 8 / 12 / 16px`). 루트 컨테이너는 `.ui-shell`(`padding: 12px; gap: 12px`).
- **반경**: 카드 `8px`(`--radius`), 버튼·입력·테이블·코드 `6px`(`--radius-sm`), 배지 `9999px`(`--radius-full`).
- **타이포 계층**:
  - 화면 제목 (`.ui-title`): `15px` / `600` / `letter-spacing: -0.015em`
  - 섹션·카드 제목 (`.ui-card-title`): `13px` / `600`
  - 본문: `13px` / `400` / `line-height: 1.5`
  - 보조·메타·테이블·컨트롤: `12px`
  - 배지·테이블 헤더: `11px` / `500`

---

## 4. 표준 UI 프리미티브 (`@agent-ui/ui-kit/styles.css`)

인라인 스타일을 반복 작성하지 말고 아래 클래스를 우선 조합합니다.

- **레이아웃**: `.ui-shell`, `.ui-header`, `.ui-title`, `.ui-subtitle`, `.ui-separator`, `.ui-empty`
- **카드**: `.ui-card` + `.ui-card-header`(`.ui-card-title`, `.ui-card-description`) + `.ui-card-content` + `.ui-card-footer`
- **버튼**: `.ui-btn` (기본 outline) · `.ui-btn-primary` · `.ui-btn-secondary` · `.ui-btn-ghost` · `.ui-btn-danger` · `.ui-btn-sm`
- **입력**: `.ui-label`, `.ui-input`, `.ui-select`, `.ui-textarea`
- **배지**: `.ui-badge` (기본) · `.ui-badge-outline` · `.ui-badge-success` · `.ui-badge-info` · `.ui-badge-warning` · `.ui-badge-destructive`
- **탭**: `.ui-tabs` 내부에 `<button className="ui-tab" data-active={isActive}>`
- **데이터 테이블**: `<div className="ui-table-wrap"><table className="ui-table">...</table></div>`
- **코드 블록**: `<pre className="ui-code">`

### 기본 화면 구조 템플릿

```tsx
<div className="ui-shell">
  <header className="ui-header">
    <div>
      <h1 className="ui-title">SQL Result Viewer</h1>
      <p className="ui-subtitle">postgres · 42 rows · 18ms</p>
    </div>
    <div style={{ display: 'flex', gap: 6 }}>
      {syncedMessage && <span className="ui-badge ui-badge-info">{syncedMessage}</span>}
    </div>
  </header>

  {error && <AlertBanner tone="danger" title="오류" items={[error]} />}

  <section className="ui-card">
    <div className="ui-card-header">
      <h2 className="ui-card-title">Query Results</h2>
      <div className="ui-tabs">
        <button type="button" className="ui-tab" data-active={tab === 'table'} onClick={() => setTab('table')}>Table</button>
        <button type="button" className="ui-tab" data-active={tab === 'json'} onClick={() => setTab('json')}>JSON</button>
      </div>
    </div>
    <div className="ui-card-content">
      <div className="ui-table-wrap">
        <table className="ui-table">...</table>
      </div>
    </div>
    <div className="ui-card-footer">
      <button type="button" className="ui-btn">복사</button>
      <button type="button" className="ui-btn ui-btn-primary">에이전트에 전달</button>
    </div>
  </section>
</div>
```

---

## 5. Do / Don't 체크리스트

- **Do**: 빈 상태는 `.ui-empty`, 오류/안내는 `@agent-ui/ui-kit`의 `AlertBanner`, 승인 게이트는 `ApprovalBar`를 재사용합니다.
- **Do**: 버튼·입력에 `focus-visible` 링이 유지되도록 기본 `outline: none`을 임의로 덮어쓰지 않습니다.
- **Don't**: 밝은/어두운 테마 중 한쪽에서만 보이는 고정 HEX 색상을 쓰지 않습니다.
- **Don't**: 화면당 `.ui-btn-primary`를 여러 개 남발하지 않습니다.
- **Don't**: 채팅으로 에이전트에게 시킬 수 있는 무거운 수동 입력 폼(명령어·제목·Diff 직접 작성 등)을 컴포넌트 안에 만들지 않습니다.
