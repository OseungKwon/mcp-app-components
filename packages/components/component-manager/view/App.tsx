import type { UiBlock, UiDocument } from '@agent-ui/core-runtime/protocol';
import { AlertBanner, DiffView, uiPick, useAgentUiBridge, type UiLocale } from '@agent-ui/ui-kit';
import React, { useEffect, useMemo, useRef, useState } from 'react';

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

function ToggleSwitch({
  checked,
  disabled,
  label,
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      style={{
        position: 'relative',
        width: 32,
        height: 18,
        borderRadius: 9999,
        border: '1px solid var(--border)',
        background: checked ? 'var(--primary)' : 'var(--muted)',
        padding: 0,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.55 : 1,
        transition: 'background-color 140ms ease',
        flexShrink: 0,
      }}
    >
      <span
        style={{
          position: 'absolute',
          top: 1,
          left: checked ? 15 : 1,
          width: 14,
          height: 14,
          borderRadius: 9999,
          background: checked ? 'var(--primary-foreground)' : 'var(--foreground)',
          transition: 'left 140ms ease',
        }}
      />
    </button>
  );
}

function renderPreviewBlock(block: UiBlock, index: number, locale: UiLocale) {
  switch (block.type) {
    case 'kv':
      return (
        <div key={index} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {block.title && (
            <div style={{ fontSize: 11, fontWeight: 500, color: 'var(--muted-foreground)' }}>{block.title}</div>
          )}
          <div className="ui-table-wrap">
            <table className="ui-table">
              <tbody>
                {block.items.map((item, idx) => (
                  <tr key={idx}>
                    <td style={{ width: '32%', color: 'var(--muted-foreground)', fontWeight: 500 }}>{item.key}</td>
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
        <div key={index} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {block.title && (
            <div style={{ fontSize: 11, fontWeight: 500, color: 'var(--muted-foreground)' }}>{block.title}</div>
          )}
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
        <div key={index} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {block.title && (
            <div style={{ fontSize: 11, fontWeight: 500, color: 'var(--muted-foreground)' }}>{block.title}</div>
          )}
          <DiffView diff={block.lines.join('\n')} />
        </div>
      );

    case 'code':
      return (
        <div key={index} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {block.title && (
            <div style={{ fontSize: 11, fontWeight: 500, color: 'var(--muted-foreground)' }}>{block.title}</div>
          )}
          <pre className="ui-code">{block.content}</pre>
        </div>
      );

    case 'callout': {
      const tone = block.tone === 'error' ? 'danger' : block.tone === 'warn' ? 'warning' : 'info';
      return (
        <AlertBanner
          key={index}
          tone={tone}
          title={block.title || uiPick(locale, 'Notice', '안내')}
          items={[block.body]}
        />
      );
    }

    default:
      return null;
  }
}

export default function App() {
  const { data, busy, error, syncedMessage, locale, client, runAction, submitAction } = useAgentUiBridge<
    unknown,
    ManagerPayload
  >('component-manager');

  const payload = data?.uiPayload;
  const catalog = payload?.catalog;
  const items = catalog?.items ?? [];

  const [filter, setFilter] = useState<'all' | 'enabled' | 'available'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<'gui' | 'terminal'>('gui');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const initializedRef = useRef(false);

  // 최초 로드 시에만 서버의 기본 선택 ID를 반영하고, 이후 사용자 클릭 선택은 덮어쓰지 않음
  useEffect(() => {
    if (!initializedRef.current && items.length > 0) {
      initializedRef.current = true;
      setSelectedId(payload?.selectedId ?? items[0]?.id ?? null);
    }
  }, [items.length, payload?.selectedId]);

  // 삭제 등으로 현재 선택 항목이 목록에서 사라졌을 때만 보정
  useEffect(() => {
    if (selectedId && items.length > 0 && !items.some((item) => item.id === selectedId)) {
      setSelectedId(items[0]?.id ?? null);
    }
  }, [items, selectedId]);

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
    setPendingId(componentId ?? '__refresh__');
    try {
      await runAction(
        () =>
          client.executeTool('manage_component_catalog', {
            action,
            componentId,
            sessionId: data?.sessionId,
          }),
        action === 'refresh' ? undefined : `[Component Manager] ${action} ${componentId ?? ''}`.trim(),
      );
    } finally {
      setPendingId(null);
    }
  };

  return (
    <div className="ui-shell">
      <header className="ui-header" style={{ alignItems: 'center' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h1 className="ui-title">Settings</h1>
            {catalog && (
              <span className="ui-badge ui-badge-outline ui-mono">
                {catalog.enabledCount}/{catalog.totalCount} active
              </span>
            )}
          </div>
          <p className="ui-subtitle">
            {payload?.notice ?? 'view is always active · toggle presets or inspect previews'}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {syncedMessage && <span className="ui-badge ui-badge-info">{syncedMessage}</span>}
          <button
            type="button"
            className="ui-btn ui-btn-ghost ui-btn-sm"
            disabled={busy}
            onClick={() => void callManager('refresh', selected?.id)}
          >
            {pendingId === '__refresh__' ? uiPick(locale, 'Refreshing...', '갱신 중...') : uiPick(locale, 'Refresh', '새로고침')}
          </button>
        </div>
      </header>

      {error && <AlertBanner tone="danger" title={uiPick(locale, 'Error', '오류')} items={[error]} />}

      {!catalog ? (
        <div className="ui-empty">
          {uiPick(
            locale,
            'Loading Component Manager data...',
            'Component Manager 데이터를 불러오는 중이거나 아직 열리지 않았습니다.',
          )}
        </div>
      ) : (
        <>
          {/* Compact component list */}
          <section className="ui-card" style={{ overflow: 'hidden' }}>
            <div className="ui-card-header" style={{ padding: '8px 12px' }}>
              <div className="ui-tabs">
                <button
                  type="button"
                  className="ui-tab"
                  data-active={filter === 'all'}
                  onClick={() => setFilter('all')}
                >
                  {uiPick(locale, 'All', '전체')} ({items.length})
                </button>
                <button
                  type="button"
                  className="ui-tab"
                  data-active={filter === 'enabled'}
                  onClick={() => setFilter('enabled')}
                >
                  {uiPick(locale, 'Active', '활성')} ({catalog.enabledCount})
                </button>
                <button
                  type="button"
                  className="ui-tab"
                  data-active={filter === 'available'}
                  onClick={() => setFilter('available')}
                >
                  {uiPick(locale, 'Inactive', '비활성')} ({items.length - catalog.enabledCount})
                </button>
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <div className="ui-card-content">
                <div className="ui-empty">
                  {uiPick(locale, 'No components in this state.', '해당 상태의 컴포넌트가 없습니다.')}
                </div>
              </div>
            ) : (
              <div>
                {filteredItems.map((item, idx) => {
                  const isSelected = selected?.id === item.id;
                  const isItemBusy = busy && pendingId === item.id;
                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedId(item.id);
                        setConfirmDeleteId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedId(item.id);
                          setConfirmDeleteId(null);
                        }
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '10px 12px',
                        borderTop: idx === 0 ? 'none' : '1px solid var(--border)',
                        borderLeft: isSelected ? '2px solid var(--foreground)' : '2px solid transparent',
                        background: isSelected ? 'var(--muted)' : 'transparent',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 13, fontWeight: 600 }}>{item.title}</span>
                          <span className="ui-badge ui-badge-outline" style={{ fontSize: 10 }}>
                            {item.mode}
                          </span>
                        </div>
                        <div
                          className="ui-mono"
                          style={{
                            fontSize: 11,
                            color: 'var(--muted-foreground)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.toolName}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                        <span
                          style={{
                            fontSize: 11,
                            color: item.enabled ? 'var(--success)' : 'var(--muted-foreground)',
                            fontWeight: 500,
                          }}
                        >
                          {isItemBusy ? '...' : item.enabled ? 'On' : 'Off'}
                        </span>
                        <ToggleSwitch
                          checked={item.enabled}
                          disabled={busy}
                          label={`${item.title} ${
                            item.enabled ? uiPick(locale, 'disable', '비활성화') : uiPick(locale, 'enable', '활성화')
                          }`}
                          onToggle={() => void callManager(item.enabled ? 'disable' : 'enable', item.id)}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Preview & Actions */}
          {selected && (
            <section className="ui-card">
              <div className="ui-card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <h2 className="ui-card-title">{selected.title}</h2>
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
                    Terminal
                  </button>
                </div>
              </div>

              <div className="ui-card-content" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {previewTab === 'gui' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'baseline',
                        gap: 8,
                        flexWrap: 'wrap',
                        paddingBottom: 6,
                        borderBottom: '1px solid var(--border)',
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 600 }}>{selected.previewDocument.title}</div>
                      {selected.previewDocument.subtitle && (
                        <div className="ui-mono" style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>
                          {selected.previewDocument.subtitle}
                        </div>
                      )}
                    </div>
                    {selected.previewDocument.blocks.map((block, idx) => renderPreviewBlock(block, idx, locale))}
                  </div>
                ) : (
                  <pre className="ui-code">{selected.previewTerminalCard}</pre>
                )}

                {confirmDeleteId === selected.id && (
                  <AlertBanner
                    tone="danger"
                    title={uiPick(locale, 'Confirm custom component deletion', '커스텀 컴포넌트 삭제 확인')}
                    items={[
                      uiPick(
                        locale,
                        `Folder ${selected.id} will be permanently deleted. Click 'Confirm delete' to remove it immediately.`,
                        `${selected.id} 폴더가 영구 삭제됩니다. '삭제 확정'을 누르면 즉시 제거됩니다.`,
                      ),
                    ]}
                  />
                )}
              </div>

              <div className="ui-card-footer" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="ui-btn ui-btn-sm"
                    disabled={busy}
                    onClick={() =>
                      void submitAction(
                        'request_edit',
                        { componentId: selected.id, title: selected.title, toolName: selected.toolName },
                        uiPick(
                          locale,
                          `[${selected.title}(${selected.id})] Request component edit`,
                          `[${selected.title}(${selected.id})] 컴포넌트 수정 요청`,
                        ),
                      )
                    }
                  >
                    {uiPick(locale, 'Request edit', '수정 요청')}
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
                          {uiPick(locale, 'Confirm delete', '삭제 확정')}
                        </button>
                        <button
                          type="button"
                          className="ui-btn ui-btn-ghost ui-btn-sm"
                          disabled={busy}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          {uiPick(locale, 'Cancel', '취소')}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="ui-btn ui-btn-danger ui-btn-sm"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(selected.id)}
                      >
                        {uiPick(locale, 'Delete', '삭제')}
                      </button>
                    ))}
                </div>

                <button
                  type="button"
                  className="ui-btn ui-btn-primary ui-btn-sm"
                  disabled={busy || !selected.enabled}
                  title={
                    selected.enabled
                      ? selected.samplePrompt
                      : uiPick(locale, 'Enable this component above first', '먼저 위 스위치로 활성화하세요')
                  }
                  onClick={() =>
                    void submitAction(
                      'run_sample_prompt',
                      { componentId: selected.id, toolName: selected.toolName, prompt: selected.samplePrompt },
                      uiPick(
                        locale,
                        `[${selected.title}] Run sample: ${selected.samplePrompt}`,
                        `[${selected.title}] 샘플 실행 요청: ${selected.samplePrompt}`,
                      ),
                    )
                  }
                >
                  {uiPick(locale, 'Run sample', '샘플 실행')}
                </button>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
