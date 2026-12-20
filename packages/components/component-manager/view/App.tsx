import type { UiBlock, UiDocument } from '@agent-ui/core-runtime/protocol';
import { AlertBanner, DiffView, useAgentUiBridge } from '@agent-ui/ui-kit';
import React, { useEffect, useMemo, useState } from 'react';

interface CatalogItem {
  id: string;
  toolName: string;
  title: string;
  description: string;
  mode: 'presenter' | 'executor';
  builtin: boolean;
  enabled: boolean;
  built: boolean;
  tuiSupport: 'toUiDocument' | 'custom-text' | 'basic';
  samplePrompt: string;
  previewDocument: UiDocument;
  previewTerminalCard: string;
}

interface ManagerPayload {
  catalog: {
    enabledCount: number;
    totalCount: number;
    declarativeBlocks: string[];
    items: CatalogItem[];
  };
  selectedId?: string;
  notice?: string;
}

function renderPreviewBlock(block: UiBlock, index: number) {
  switch (block.type) {
    case 'kv':
      return (
        <div key={index} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {block.title && <div className="ui-label">{block.title}</div>}
          <div className="ui-table-wrap">
            <table className="ui-table">
              <tbody>
                {block.items.map((item, idx) => (
                  <tr key={idx}>
                    <td style={{ width: '34%', color: 'var(--muted-foreground)', fontWeight: 500 }}>{item.key}</td>
                    <td className="ui-mono" style={{ wordBreak: 'break-all' }}>
                      {item.value}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );

    case 'table':
      return (
        <div key={index} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {block.title && <div className="ui-label">{block.title}</div>}
          <div className="ui-table-wrap">
            <table className="ui-table">
              <thead>
                <tr>
                  {block.columns.map((col, idx) => (
                    <th key={idx}>{col}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className={cIdx === 0 ? 'ui-mono' : undefined}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );

    case 'diff':
      return (
        <div key={index} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {block.title && <div className="ui-label">{block.title}</div>}
          <DiffView diff={block.lines.join('\n')} />
        </div>
      );

    case 'code':
      return (
        <div key={index} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {block.title && <div className="ui-label">{block.title}</div>}
          <pre className="ui-code">{block.content}</pre>
        </div>
      );

    case 'callout': {
      const tone = block.tone === 'error' ? 'danger' : block.tone === 'warn' ? 'warning' : 'info';
      return <AlertBanner key={index} tone={tone} title={block.title || '안내'} items={[block.body]} />;
    }

    default:
      return null;
  }
}

export default function App() {
  const { data, busy, error, syncedMessage, client, runAction, submitAction } = useAgentUiBridge<
    unknown,
    ManagerPayload
  >('component-manager');

  const payload = data?.uiPayload;
  const catalog = payload?.catalog;
  const items = catalog?.items ?? [];

  const [filter, setFilter] = useState<'all' | 'enabled' | 'available'>('all');
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [previewTab, setPreviewTab] = useState<'gui' | 'terminal'>('gui');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (payload?.selectedId) {
      setSelectedId(payload.selectedId);
    } else if (!selectedId && items.length > 0) {
      setSelectedId(items[0]?.id);
    }
  }, [payload?.selectedId, items, selectedId]);

  const filteredItems = useMemo(() => {
    if (filter === 'enabled') return items.filter((item) => item.enabled);
    if (filter === 'available') return items.filter((item) => !item.enabled);
    return items;
  }, [items, filter]);

  const selected = useMemo(
    () => items.find((item) => item.id === selectedId) ?? filteredItems[0] ?? items[0] ?? null,
    [items, filteredItems, selectedId],
  );

  const callManager = async (action: 'refresh' | 'enable' | 'disable' | 'delete', componentId?: string) => {
    setConfirmDeleteId(null);
    await runAction(
      () =>
        client.executeTool('manage_component_catalog', {
          action,
          componentId,
          sessionId: data?.sessionId,
        }),
      action === 'refresh'
        ? undefined
        : `[Component Manager] ${action} ${componentId ?? ''}`.trim(),
    );
  };

  return (
    <div className="ui-shell">
      <header className="ui-header">
        <div style={{ minWidth: 0 }}>
          <h1 className="ui-title">Component Manager</h1>
          <p className="ui-subtitle">
            {catalog
              ? `${catalog.enabledCount} / ${catalog.totalCount} enabled · render_ui (${catalog.declarativeBlocks.length} blocks) always on`
              : 'MCP App 컴포넌트 및 프리셋 관리'}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {syncedMessage && <span className="ui-badge ui-badge-info">{syncedMessage}</span>}
          <button
            type="button"
            className="ui-btn ui-btn-sm"
            disabled={busy}
            onClick={() => void callManager('refresh', selected?.id)}
          >
            새로고침
          </button>
        </div>
      </header>

      {error && <AlertBanner tone="danger" title="오류" items={[error]} />}
      {payload?.notice && !error && <AlertBanner tone="info" title="상태" items={[payload.notice]} />}

      {!catalog ? (
        <div className="ui-empty">
          에이전트에서 Component Manager(`open_component_manager`)를 호출하면 프리셋 목록과 프리뷰가 표시됩니다.
        </div>
      ) : (
        <>
          <section className="ui-card">
            <div className="ui-card-header" style={{ flexWrap: 'wrap' }}>
              <h2 className="ui-card-title">컴포넌트 목록 ({filteredItems.length})</h2>
              <div className="ui-tabs">
                <button
                  type="button"
                  className="ui-tab"
                  data-active={filter === 'all'}
                  onClick={() => setFilter('all')}
                >
                  전체 {items.length}
                </button>
                <button
                  type="button"
                  className="ui-tab"
                  data-active={filter === 'enabled'}
                  onClick={() => setFilter('enabled')}
                >
                  활성 {catalog.enabledCount}
                </button>
                <button
                  type="button"
                  className="ui-tab"
                  data-active={filter === 'available'}
                  onClick={() => setFilter('available')}
                >
                  선택 가능 {items.length - catalog.enabledCount}
                </button>
              </div>
            </div>

            <div className="ui-card-content" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {filteredItems.length === 0 ? (
                <div className="ui-empty">해당 조건의 컴포넌트가 없습니다.</div>
              ) : (
                filteredItems.map((item) => {
                  const isSelected = selected?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(item.id);
                        setConfirmDeleteId(null);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        width: '100%',
                        textAlign: 'left',
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        border: isSelected ? '1px solid var(--foreground)' : '1px solid var(--border)',
                        background: isSelected ? 'var(--muted)' : 'var(--background)',
                        color: 'var(--foreground)',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{item.title}</div>
                        <div className="ui-mono" style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>
                          {item.toolName}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', flexShrink: 0 }}>
                        <span className="ui-badge ui-badge-outline">{item.mode}</span>
                        {item.builtin && <span className="ui-badge ui-badge-outline">preset</span>}
                        <span className={item.enabled ? 'ui-badge ui-badge-success' : 'ui-badge'}>
                          {item.enabled ? 'enabled' : 'available'}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {selected && (
            <section className="ui-card">
              <div className="ui-card-header" style={{ flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <h2 className="ui-card-title">{selected.title}</h2>
                    <span className={selected.enabled ? 'ui-badge ui-badge-success' : 'ui-badge'}>
                      {selected.enabled ? 'enabled' : 'available'}
                    </span>
                    <span className="ui-badge ui-badge-outline">{selected.mode}</span>
                  </div>
                  <p className="ui-card-description">{selected.description || selected.toolName}</p>
                </div>
                <div className="ui-tabs">
                  <button
                    type="button"
                    className="ui-tab"
                    data-active={previewTab === 'gui'}
                    onClick={() => setPreviewTab('gui')}
                  >
                    UI Preview
                  </button>
                  <button
                    type="button"
                    className="ui-tab"
                    data-active={previewTab === 'terminal'}
                    onClick={() => setPreviewTab('terminal')}
                  >
                    Terminal Card
                  </button>
                </div>
              </div>

              <div className="ui-card-content" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {previewTab === 'gui' ? (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      padding: 10,
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border)',
                      background: 'var(--background)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{selected.previewDocument.title}</div>
                        {selected.previewDocument.subtitle && (
                          <div className="ui-mono" style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>
                            {selected.previewDocument.subtitle}
                          </div>
                        )}
                      </div>
                      {selected.previewDocument.tags && (
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {selected.previewDocument.tags.map((tag, idx) => (
                            <span key={idx} className="ui-badge ui-badge-outline">
                              {tag.label}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    {selected.previewDocument.blocks.map((block, idx) => renderPreviewBlock(block, idx))}
                  </div>
                ) : (
                  <pre className="ui-code">{selected.previewTerminalCard}</pre>
                )}

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--muted)',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                    <div className="ui-label">샘플 프롬프트</div>
                    <div style={{ fontSize: 12, color: 'var(--foreground)' }}>{selected.samplePrompt}</div>
                  </div>
                  <button
                    type="button"
                    className="ui-btn ui-btn-sm"
                    disabled={busy || !selected.enabled}
                    onClick={() =>
                      void submitAction(
                        'run_sample_prompt',
                        { componentId: selected.id, toolName: selected.toolName, prompt: selected.samplePrompt },
                        `[${selected.title}] 샘플 프롬프트 실행 요청: ${selected.samplePrompt}`,
                      )
                    }
                  >
                    테스트 요청
                  </button>
                </div>

                {confirmDeleteId === selected.id && (
                  <AlertBanner
                    tone="danger"
                    title="커스텀 컴포넌트 삭제 확인"
                    items={[`${selected.id} 폴더와 빌드 산출물이 영구 삭제됩니다. 아래 '삭제 확정'을 누르면 즉시 삭제됩니다.`]}
                  />
                )}
              </div>

              <div className="ui-card-footer" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="ui-btn ui-btn-secondary ui-btn-sm"
                    disabled={busy}
                    onClick={() =>
                      void submitAction(
                        'request_edit',
                        { componentId: selected.id, title: selected.title, toolName: selected.toolName },
                        `[${selected.title}(${selected.id})] 컴포넌트 수정 요청`,
                      )
                    }
                  >
                    수정 요청
                  </button>

                  {!selected.builtin &&
                    (confirmDeleteId === selected.id ? (
                      <>
                        <button
                          type="button"
                          className="ui-btn ui-btn-danger ui-btn-sm"
                          disabled={busy}
                          onClick={() => void callManager('delete', selected.id)}
                        >
                          삭제 확정
                        </button>
                        <button
                          type="button"
                          className="ui-btn ui-btn-ghost ui-btn-sm"
                          disabled={busy}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          취소
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="ui-btn ui-btn-danger ui-btn-sm"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(selected.id)}
                      >
                        삭제
                      </button>
                    ))}
                </div>

                <button
                  type="button"
                  className={selected.enabled ? 'ui-btn ui-btn-sm' : 'ui-btn ui-btn-primary ui-btn-sm'}
                  disabled={busy}
                  onClick={() => void callManager(selected.enabled ? 'disable' : 'enable', selected.id)}
                >
                  {selected.enabled ? '비활성화' : '활성화'}
                </button>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
