import type { UiBlock, UiChartSeries, UiDocument, UiFormBlock } from '@agent-ui/core-runtime/protocol';
import { AlertBanner, ApprovalBar, DiffView, JsonTree, uiPick, useAgentUiBridge, type UiLocale } from '@agent-ui/ui-kit';
import React, { useState } from 'react';

const SERIES_COLORS: Record<string, string> = {
  green: 'var(--success)',
  amber: 'var(--warning)',
  red: 'var(--destructive)',
  blue: 'var(--info)',
  purple: '#a855f7',
  cyan: '#06b6d4',
};
const DEFAULT_COLORS = ['var(--success)', 'var(--warning)', 'var(--info)', 'var(--destructive)', '#a855f7', '#06b6d4'];

function statusBadgeClass(status?: string): string {
  switch (status) {
    case 'ok':
      return 'ui-badge ui-badge-success';
    case 'warn':
      return 'ui-badge ui-badge-warning';
    case 'error':
      return 'ui-badge ui-badge-destructive';
    default:
      return 'ui-badge ui-badge-info';
  }
}

function SvgLineChart({ title, unit, series }: { title: string; unit?: string; series: UiChartSeries[] }) {
  const allVals = series.flatMap((s) => s.values);
  const minVal = allVals.length ? Math.min(...allVals) : 0;
  const maxVal = allVals.length ? Math.max(...allVals) : 1;
  const span = maxVal - minVal || 1;
  const width = 560;
  const height = 110;
  const padX = 8;
  const padY = 10;
  const baseY = height - padY;

  const firstSeries = series[0];
  const firstColor =
    firstSeries && ((firstSeries.color && SERIES_COLORS[firstSeries.color]) || DEFAULT_COLORS[0]!);
  const firstAreaPts =
    firstSeries && firstSeries.values.length > 1
      ? [
          `${padX},${baseY}`,
          ...firstSeries.values.map((v, i) => {
            const x = padX + (i / (firstSeries.values.length - 1)) * (width - padX * 2);
            const y = baseY - ((v - minVal) / span) * (height - padY * 2);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          }),
          `${width - padX},${baseY}`,
        ].join(' ')
      : null;

  return (
    <section className="ui-card" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="ui-card-header" style={{ flexWrap: 'wrap', gap: 6 }}>
        <h2 className="ui-card-title">{title}</h2>
        <div style={{ display: 'flex', gap: 8, fontSize: 10.5, flexWrap: 'wrap' }}>
          {series.map((s, idx) => {
            const color = (s.color && SERIES_COLORS[s.color]) || DEFAULT_COLORS[idx % DEFAULT_COLORS.length]!;
            const last = s.values[s.values.length - 1] ?? 0;
            return (
              <span key={s.label} className="ui-mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <span style={{ width: 7, height: 7, borderRadius: 2, background: color, display: 'inline-block' }} />
                <span style={{ color: 'var(--muted-foreground)' }}>{s.label}:</span>
                <strong>
                  {last}
                  {unit ? ` ${unit}` : ''}
                </strong>
              </span>
            );
          })}
        </div>
      </div>

      <div className="ui-card-content" style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
        <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 110, display: 'block' }}>
          {[0, 0.5, 1].map((t) => {
            const y = padY + t * (height - padY * 2);
            return (
              <line
                key={t}
                x1={padX}
                y1={y}
                x2={width - padX}
                y2={y}
                stroke="var(--border)"
                strokeDasharray="3 3"
                strokeWidth={1}
              />
            );
          })}
          {firstAreaPts && firstColor && (
            <polygon points={firstAreaPts} fill={firstColor} fillOpacity={0.1} />
          )}
          {series.map((s, idx) => {
            const color = (s.color && SERIES_COLORS[s.color]) || DEFAULT_COLORS[idx % DEFAULT_COLORS.length]!;
            const pts = s.values
              .map((v, i) => {
                const x =
                  s.values.length === 1
                    ? width / 2
                    : padX + (i / (s.values.length - 1)) * (width - padX * 2);
                const y = baseY - ((v - minVal) / span) * (height - padY * 2);
                return `${x.toFixed(1)},${y.toFixed(1)}`;
              })
              .join(' ');
            return (
              <polyline
                key={s.label}
                fill="none"
                stroke={color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                points={pts}
              />
            );
          })}
        </svg>
        <div
          className="ui-mono"
          style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--muted-foreground)', marginTop: 2 }}
        >
          <span>
            min: {minVal}
            {unit ? ` ${unit}` : ''}
          </span>
          <span>
            max: {maxVal}
            {unit ? ` ${unit}` : ''}
          </span>
        </div>
      </div>
    </section>
  );
}

function computeBlockSpans(blocks: UiBlock[]): string[] {
  const spans = new Array<string>(blocks.length).fill('ui-span-12');
  let i = 0;
  while (i < blocks.length) {
    const b = blocks[i]!;
    if (b.type === 'chart') {
      let end = i;
      while (end < blocks.length && blocks[end]!.type === 'chart') end++;
      const count = end - i;
      if (count >= 2) {
        const pairEnd = count % 2 === 0 ? end : end - 1;
        for (let j = i; j < pairEnd; j++) spans[j] = 'ui-span-6';
      }
      i = end;
      continue;
    }
    if (b.type === 'table' && b.columns.length <= 6) {
      let end = i;
      while (end < blocks.length) {
        const cur = blocks[end]!;
        if (cur.type === 'table' && cur.columns.length <= 6) end++;
        else break;
      }
      const count = end - i;
      if (count >= 2) {
        const pairEnd = count % 2 === 0 ? end : end - 1;
        for (let j = i; j < pairEnd; j++) spans[j] = 'ui-span-6-wide';
      }
      i = end;
      continue;
    }
    i++;
  }
  return spans;
}

function FormBlockView({
  block,
  busy,
  locale,
  onSubmit,
}: {
  block: UiFormBlock;
  busy: boolean;
  locale: UiLocale;
  onSubmit: (actionId: string, values: Record<string, unknown>, note?: string) => void;
}) {
  const [values, setValues] = useState<Record<string, string | boolean>>(() => {
    const initial: Record<string, string | boolean> = {};
    for (const f of block.fields) {
      if (f.kind === 'checkbox') initial[f.name] = f.defaultValue === 'true';
      else if (f.kind === 'select') initial[f.name] = f.defaultValue ?? f.options?.[0] ?? '';
      else initial[f.name] = f.defaultValue ?? '';
    }
    return initial;
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(block.actionId, values, block.title ?? block.actionId);
  };

  return (
    <form onSubmit={handleSubmit} className="ui-card">
      {block.title && (
        <div className="ui-card-header">
          <h2 className="ui-card-title">{block.title}</h2>
        </div>
      )}
      <div className="ui-card-content" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {block.fields.map((field) => {
          const val = values[field.name];
          if (field.kind === 'checkbox') {
            return (
              <label
                key={field.name}
                style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' }}
              >
                <input
                  type="checkbox"
                  checked={Boolean(val)}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.checked }))}
                />
                <span>
                  {field.label}
                  {field.required ? ' *' : ''}
                </span>
              </label>
            );
          }
          return (
            <div key={field.name}>
              <label className="ui-label">
                {field.label}
                {field.required ? ' *' : ''}
              </label>
              {field.kind === 'textarea' ? (
                <textarea
                  className="ui-textarea"
                  style={{ width: '100%' }}
                  rows={3}
                  required={field.required}
                  placeholder={field.placeholder}
                  value={String(val ?? '')}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                />
              ) : field.kind === 'select' ? (
                <select
                  className="ui-select"
                  style={{ width: '100%' }}
                  required={field.required}
                  value={String(val ?? '')}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                >
                  {(field.options ?? []).map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="ui-input"
                  style={{ width: '100%' }}
                  type="text"
                  required={field.required}
                  placeholder={field.placeholder}
                  value={String(val ?? '')}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="ui-card-footer">
        <button type="submit" className="ui-btn ui-btn-primary" disabled={busy}>
          {busy ? uiPick(locale, 'Submitting…', '전송 중…') : (block.submitLabel ?? uiPick(locale, 'Submit', '제출'))}
        </button>
      </div>
    </form>
  );
}

export default function App() {
  const { data, busy, error, syncedMessage, locale, submitAction, client, runAction, display, toggleFullscreen } = useAgentUiBridge<
    unknown,
    { document?: UiDocument }
  >('universal');
  const doc = data?.uiPayload?.document;
  const pendingPlan = data?.pendingPlan;
  const cardTitle = doc?.title ?? data?.componentId ?? uiPick(locale, 'Approval card', '승인 카드');

  const renderBlock = (block: UiBlock, idx: number | string): React.ReactNode => {
        switch (block.type) {
          case 'chart':
            return <SvgLineChart key={idx} title={block.title} unit={block.unit} series={block.series} />;
          case 'callout':
            return (
              <AlertBanner
                key={idx}
                tone={block.tone === 'error' ? 'danger' : block.tone === 'warn' ? 'warning' : 'info'}
                title={block.title}
                items={block.body.split('\n')}
              />
            );
          case 'kv': {
            const useKpiTiles =
              block.items.length >= 3 && block.items.every((it) => (it.masked ? 8 : it.value.length) <= 48);
            const toneColor = (tone?: string) =>
              tone === 'error'
                ? 'var(--destructive)'
                : tone === 'warn'
                  ? 'var(--warning)'
                  : tone === 'ok'
                    ? 'var(--success)'
                    : 'var(--foreground)';
            return (
              <section key={idx} className="ui-card">
                {block.title && (
                  <div className="ui-card-header">
                    <h2 className="ui-card-title">{block.title}</h2>
                  </div>
                )}
                {useKpiTiles ? (
                  <div className="ui-card-content">
                    <div className="ui-kpi-grid">
                      {block.items.map((it, ii) => (
                        <div
                          key={ii}
                          className="ui-kpi-tile"
                          style={
                            it.tone === 'error' || it.tone === 'warn' || it.tone === 'ok'
                              ? { borderLeft: `2px solid ${toneColor(it.tone)}` }
                              : undefined
                          }
                        >
                          <div className="ui-kpi-label" title={it.key}>
                            {it.key}
                          </div>
                          <div className="ui-kpi-value" style={{ color: toneColor(it.tone) }}>
                            {it.masked ? '••••••••' : it.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div
                    className="ui-card-content"
                    style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, auto) 1fr', gap: '6px 12px', fontSize: 12 }}
                  >
                    {block.items.map((it, ii) => (
                      <React.Fragment key={ii}>
                        <div style={{ color: 'var(--muted-foreground)' }}>{it.key}</div>
                        <div
                          className="ui-mono"
                          style={{
                            fontWeight: 600,
                            color: toneColor(it.tone),
                          }}
                        >
                          {it.masked ? '••••••••' : it.value}
                        </div>
                      </React.Fragment>
                    ))}
                  </div>
                )}
              </section>
            );
          }
          case 'table':
            return (
              <section key={idx} className="ui-card">
                {block.title && (
                  <div className="ui-card-header">
                    <h2 className="ui-card-title">{block.title}</h2>
                  </div>
                )}
                <div className="ui-card-content">
                  <div className="ui-table-wrap">
                    <table className="ui-table">
                      <thead>
                        <tr>
                          {block.columns.map((c, ci) => (
                            <th key={ci}>{c}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {block.rows.map((r, ri) => (
                          <tr key={ri}>
                            {block.columns.map((_, ci) => (
                              <td key={ci}>{r[ci] ?? ''}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            );
          case 'code': {
            let parsedJson: unknown = undefined;
            if (block.language?.toLowerCase() === 'json') {
              try {
                parsedJson = JSON.parse(block.content);
              } catch {
                parsedJson = undefined;
              }
            }
            return (
              <section key={idx} className="ui-card">
                {block.title && (
                  <div className="ui-card-header">
                    <h2 className="ui-card-title">{block.title}</h2>
                    {block.language && <span className="ui-badge ui-badge-outline ui-mono">{block.language}</span>}
                  </div>
                )}
                <div className="ui-card-content">
                  {parsedJson !== undefined ? (
                    <JsonTree data={parsedJson} locale={locale} />
                  ) : block.collapsed ? (
                    // 긴 원문 소스 등: 처음엔 접어 두고 필요할 때 펼친다
                    <details>
                      <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--ui-muted)' }}>
                        {uiPick(
                          locale,
                          `Show ${block.content.split('\n').length} lines`,
                          `${block.content.split('\n').length}줄 펼쳐 보기`,
                        )}
                      </summary>
                      <pre className="ui-code" style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>
                        {block.content}
                      </pre>
                    </details>
                  ) : (
                    <pre className="ui-code" style={{ whiteSpace: 'pre-wrap' }}>
                      {block.content}
                    </pre>
                  )}
                </div>
              </section>
            );
          }
          case 'diff':
            return (
              <section key={idx} className="ui-card">
                {block.title && (
                  <div className="ui-card-header">
                    <h2 className="ui-card-title">{block.title}</h2>
                  </div>
                )}
                <div className="ui-card-content">
                  <DiffView diff={block.lines.join('\n')} />
                </div>
              </section>
            );
          case 'actions':
            return (
              <section key={idx} className="ui-card">
                {block.title && (
                  <div className="ui-card-header">
                    <h2 className="ui-card-title">{block.title}</h2>
                  </div>
                )}
                <div className="ui-card-content" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {block.buttons.map((btn) => {
                    const cls =
                      btn.tone === 'primary'
                        ? 'ui-btn ui-btn-primary'
                        : btn.tone === 'danger'
                          ? 'ui-btn ui-btn-danger'
                          : 'ui-btn';
                    return (
                      <button
                        key={btn.id}
                        type="button"
                        className={cls}
                        disabled={busy}
                        onClick={() => void submitAction(btn.id, btn.payload, btn.label)}
                      >
                        {btn.label}
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          case 'form':
            return (
              <FormBlockView
                key={idx}
                block={block}
                busy={busy}
                locale={locale}
                onSubmit={(actionId, values, note) => void submitAction(actionId, values, note)}
              />
            );
        }
      };

  // 전용 UI가 없는 커스텀 executor도 GUI에서 승인할 수 있도록 공통 승인 바와 details 블록을 그린다
  const approval = pendingPlan ? (
    <>
      <ApprovalBar
        planId={pendingPlan.planId}
        planHash={pendingPlan.planHash}
        expiresAt={pendingPlan.expiresAt}
        reviewCard={pendingPlan.reviewCard}
        busy={busy}
        locale={locale}
        fullscreen={display.mode === 'fullscreen'}
        maxHeight={display.maxHeight}
        onToggleFullscreen={display.canFullscreen ? () => void toggleFullscreen() : undefined}
        onApprove={(planId, planHash) => {
          void runAction(async () => {
            const next = await client.approvePlan(planId, planHash);
            const result = next.summary ? JSON.stringify(next.summary).slice(0, 2000) : '';
            // 메시지가 입력창에 머물러도 다음 턴에 모델이 승인 사실을 알 수 있게 컨텍스트를 먼저 갱신한다
            await client.syncContext(
              uiPick(
                locale,
                `[${cardTitle}] Approved and executed once. Result: ${result || '(no summary)'}`,
                `[${cardTitle}] 사용자가 승인해 1회 실행함. 결과: ${result || '(요약 없음)'}`,
              ),
            );
            await client.sendMessage(
              uiPick(
                locale,
                `${cardTitle}: Approved plan executed once.${result ? ` Result: ${result}` : ''} Please check the result and continue.`,
                `${cardTitle}: 승인한 계획을 1회 실행했어요.${result ? ` 결과: ${result}` : ''} 결과를 확인하고 이어서 진행해 줘.`,
              ),
            );
            return next;
          });
        }}
        onCancel={(planId) => {
          void runAction(async () => {
            const next = await client.cancelPlan(planId);
            await client.syncContext(
              uiPick(locale, `[${cardTitle}] Cancelled by user`, `[${cardTitle}] 사용자가 실행을 취소함`),
            );
            await client.sendMessage(
              uiPick(locale, `${cardTitle}: Execution cancelled.`, `${cardTitle}: 실행을 취소했어요.`),
            );
            return next;
          });
        }}
      >
        {pendingPlan.reviewCard.details?.map((block, idx) => renderBlock(block, `detail-${idx}`))}
      </ApprovalBar>
    </>
  ) : null;

  if (!doc) {
    if (pendingPlan) {
      return (
        <div className="ui-shell">
          {error && <AlertBanner tone="danger" title={uiPick(locale, 'Error', '오류')} items={[error]} />}
          {approval}
        </div>
      );
    }
    return (
      <div className="ui-shell">
        <div className="ui-empty">
          {locale === 'ko' ? (
            <>
              UI 문서(<code className="ui-mono">view</code>)를 기다리는 중입니다.
            </>
          ) : (
            <>
              Waiting for a UI document (<code className="ui-mono">view</code>).
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="ui-shell">
      <header className="ui-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className={statusBadgeClass(doc.status)}>{(doc.status ?? 'info').toUpperCase()}</span>
            <h1 className="ui-title">{doc.title}</h1>
          </div>
          {doc.subtitle && <p className="ui-subtitle">{doc.subtitle}</p>}
          {((doc.tags && doc.tags.length > 0) || (doc.meta && doc.meta.length > 0)) && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {doc.tags?.map((t, i) => (
                <span key={`tag-${i}`} className="ui-badge">
                  #{t.label}
                </span>
              ))}
              {doc.meta?.map((m, i) => (
                <span key={`meta-${i}`} className="ui-badge ui-badge-outline">
                  <span style={{ color: 'var(--muted-foreground)' }}>{m.key}:</span> {m.value}
                </span>
              ))}
            </div>
          )}
        </div>
        {syncedMessage && <span className="ui-badge ui-badge-info">{syncedMessage}</span>}
      </header>

      {error && <AlertBanner tone="danger" title={uiPick(locale, 'Error', '오류')} items={[error]} />}

      {approval}

      {(() => {
        const spans = computeBlockSpans(doc.blocks);
        return (
          <div className="ui-dashboard-grid">
            {doc.blocks.map((block, idx) => (
              <div key={idx} className={spans[idx]}>
                {renderBlock(block, idx)}
              </div>
            ))}
          </div>
        );
      })()}

      {data?.lastAction && (
        <AlertBanner
          tone="info"
          title={`${uiPick(locale, 'Submitted', '제출 완료')}: ${data.lastAction.actionId}`}
          items={[
            ...(data.lastAction.note ? [data.lastAction.note] : []),
            ...(data.lastAction.payload ? [JSON.stringify(data.lastAction.payload)] : []),
          ]}
        />
      )}
    </div>
  );
}
