import { AlertBanner, useAgentUiBridge } from '@agent-ui/ui-kit';
import React, { useMemo, useState } from 'react';

type RowRecord = Record<string, unknown>;

interface UiPayload {
  title?: string;
  query?: string;
  database?: string;
  executionTimeMs?: number;
  columns?: string[];
  rows?: RowRecord[];
  totalRows?: number;
}

type SortDirection = 'asc' | 'desc';

interface SortState {
  column: string;
  direction: SortDirection;
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return formatCellValue(a).localeCompare(formatCellValue(b), undefined, { numeric: true });
}

export default function App() {
  const { data, busy, error, syncedMessage, submitAction } = useAgentUiBridge<unknown, UiPayload>('sql-result-viewer');
  const payload = data?.uiPayload;
  const rows = payload?.rows ?? [];

  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortState | null>(null);
  const [showQuery, setShowQuery] = useState(true);
  const [note, setNote] = useState('');

  const columns = useMemo(() => {
    if (payload?.columns && payload.columns.length > 0) return payload.columns;
    const seen = new Set<string>();
    for (const row of rows) {
      for (const key of Object.keys(row)) seen.add(key);
    }
    return Array.from(seen);
  }, [payload?.columns, rows]);

  const indexedRows = useMemo(() => rows.map((row, index) => ({ index, row })), [rows]);

  const visibleRows = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    const filtered = keyword
      ? indexedRows.filter(({ row }) =>
          columns.some((col) => formatCellValue(row[col]).toLowerCase().includes(keyword)),
        )
      : indexedRows;

    if (!sort) return filtered;
    const factor = sort.direction === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => compareValues(a.row[sort.column], b.row[sort.column]) * factor);
  }, [indexedRows, columns, search, sort]);

  const selectedSet = useMemo(() => new Set(selectedIndices), [selectedIndices]);
  const visibleIndices = useMemo(() => visibleRows.map((item) => item.index), [visibleRows]);
  const allVisibleSelected =
    visibleIndices.length > 0 && visibleIndices.every((idx) => selectedSet.has(idx));

  const toggleRow = (rowIndex: number) => {
    setSelectedIndices((prev) =>
      prev.includes(rowIndex) ? prev.filter((x) => x !== rowIndex) : [...prev, rowIndex],
    );
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIndices);
      setSelectedIndices((prev) => prev.filter((idx) => !visibleSet.has(idx)));
    } else {
      setSelectedIndices((prev) => Array.from(new Set([...prev, ...visibleIndices])));
    }
  };

  const toggleSort = (column: string) => {
    setSort((prev) => {
      if (!prev || prev.column !== column) return { column, direction: 'asc' };
      if (prev.direction === 'asc') return { column, direction: 'desc' };
      return null;
    });
  };

  const handleSubmit = async () => {
    if (busy || selectedIndices.length === 0) return;
    const orderedIndices = [...selectedIndices].sort((a, b) => a - b);
    const selectedRows = orderedIndices.map((idx) => rows[idx]).filter((r): r is RowRecord => r !== undefined);
    const trimmedNote = note.trim();
    const summaryNote = trimmedNote
      ? `${selectedRows.length}개 행 선택 - ${trimmedNote}`
      : `SQL 결과에서 ${selectedRows.length}개 행을 선택했습니다.`;

    await submitAction(
      'select_rows',
      {
        selectedIndices: orderedIndices,
        selectedRows,
        selectedCount: selectedRows.length,
        columns,
        query: payload?.query,
        database: payload?.database,
        note: trimmedNote || undefined,
      },
      summaryNote,
    );
  };

  const hasData = Boolean(payload?.query || rows.length > 0 || columns.length > 0);
  const lastActionCount =
    typeof data?.lastAction?.payload?.selectedCount === 'number'
      ? data.lastAction.payload.selectedCount
      : null;

  return (
    <div className="ui-shell">
      <header className="ui-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <h1 className="ui-title">{payload?.title || 'SQL Result Viewer'}</h1>
            {payload?.database && <span className="ui-badge ui-badge-info ui-mono">{payload.database}</span>}
          </div>
          {hasData && (
            <p className="ui-subtitle ui-mono">
              {payload?.totalRows !== undefined && payload.totalRows > rows.length
                ? `${rows.length} / ${payload.totalRows} rows`
                : `${rows.length} rows`}
              {` · ${columns.length} cols`}
              {payload?.executionTimeMs !== undefined ? ` · ${payload.executionTimeMs} ms` : ''}
            </p>
          )}
        </div>
        {syncedMessage && <span className="ui-badge ui-badge-info">{syncedMessage}</span>}
      </header>

      {error && <AlertBanner tone="danger" title="오류" items={[error]} />}

      {!hasData ? (
        <div className="ui-empty">에이전트가 SQL 쿼리 결과를 전달하면 여기에 표로 표시됩니다.</div>
      ) : (
        <>
          {payload?.query && (
            <section className="ui-card">
              <div className="ui-card-header">
                <h2 className="ui-card-title">SQL 쿼리</h2>
                <button
                  type="button"
                  className="ui-btn ui-btn-ghost ui-btn-sm"
                  onClick={() => setShowQuery((prev) => !prev)}
                >
                  {showQuery ? '접기' : '펼치기'}
                </button>
              </div>
              {showQuery && (
                <div className="ui-card-content">
                  <pre className="ui-code" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                    {payload.query}
                  </pre>
                </div>
              )}
            </section>
          )}

          <section className="ui-card">
            <div className="ui-card-header" style={{ flexWrap: 'wrap' }}>
              <input
                type="text"
                className="ui-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="결과 행 검색..."
                style={{ flex: '1 1 180px', minWidth: 140 }}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="ui-btn ui-btn-sm"
                  disabled={visibleRows.length === 0}
                  onClick={toggleSelectAllVisible}
                >
                  {allVisibleSelected ? '표시 행 해제' : '표시 행 전체 선택'}
                </button>
                {selectedIndices.length > 0 && (
                  <button
                    type="button"
                    className="ui-btn ui-btn-ghost ui-btn-sm"
                    onClick={() => setSelectedIndices([])}
                  >
                    전체 해제
                  </button>
                )}
              </div>
            </div>

            <div className="ui-card-content" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {columns.length === 0 || visibleRows.length === 0 ? (
                <div className="ui-empty">
                  {rows.length === 0 ? '조회된 행이 없습니다.' : '검색 조건과 일치하는 행이 없습니다.'}
                </div>
              ) : (
                <div className="ui-table-wrap" style={{ maxHeight: 360 }}>
                  <table className="ui-table">
                    <thead>
                      <tr>
                        <th style={{ width: 34, textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            aria-label="표시된 행 전체 선택"
                            checked={allVisibleSelected}
                            onChange={toggleSelectAllVisible}
                          />
                        </th>
                        <th style={{ width: 40, textAlign: 'right' }}>#</th>
                        {columns.map((col) => {
                          const isSorted = sort?.column === col;
                          const arrow = isSorted ? (sort.direction === 'asc' ? ' ▲' : ' ▼') : '';
                          return (
                            <th
                              key={col}
                              onClick={() => toggleSort(col)}
                              style={{ cursor: 'pointer', userSelect: 'none' }}
                              title="클릭하여 정렬"
                            >
                              <span className="ui-mono">{col}</span>
                              {arrow && <span style={{ color: 'var(--info)', fontSize: 10 }}>{arrow}</span>}
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRows.map(({ index, row }) => {
                        const checked = selectedSet.has(index);
                        return (
                          <tr
                            key={index}
                            onClick={() => toggleRow(index)}
                            style={{
                              cursor: 'pointer',
                              background: checked ? 'var(--info-soft)' : undefined,
                            }}
                          >
                            <td style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                aria-label={`${index + 1}번 행 선택`}
                                checked={checked}
                                onChange={() => toggleRow(index)}
                              />
                            </td>
                            <td className="ui-mono" style={{ textAlign: 'right', color: 'var(--muted-foreground)', fontSize: 11 }}>
                              {index + 1}
                            </td>
                            {columns.map((col) => {
                              const val = row[col];
                              const isNull = val === null || val === undefined;
                              const isNumber = typeof val === 'number';
                              return (
                                <td
                                  key={col}
                                  className={isNumber || typeof val === 'object' ? 'ui-mono' : undefined}
                                  style={{
                                    textAlign: isNumber ? 'right' : 'left',
                                    maxWidth: 280,
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                    color: isNull ? 'var(--muted-foreground)' : 'var(--foreground)',
                                    fontStyle: isNull ? 'italic' : 'normal',
                                  }}
                                  title={formatCellValue(val)}
                                >
                                  {formatCellValue(val)}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <input
                type="text"
                className="ui-input"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="에이전트에 함께 전달할 메모 (선택, 예: 이 주문들 환불 처리해줘)"
                style={{ width: '100%' }}
              />
            </div>

            <div className="ui-card-footer" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>
                {selectedIndices.length > 0
                  ? `${selectedIndices.length}개 행 선택됨`
                  : '전달할 행을 표에서 선택하세요.'}
              </span>
              <button
                type="button"
                className="ui-btn ui-btn-primary"
                disabled={busy || selectedIndices.length === 0}
                onClick={() => void handleSubmit()}
              >
                {busy ? '전송 중…' : `선택 행 전달 (${selectedIndices.length})`}
              </button>
            </div>
          </section>
        </>
      )}

      {data?.lastAction && (
        <AlertBanner
          tone="info"
          title={`전달 완료: ${lastActionCount !== null ? `${lastActionCount}개 행` : data.lastAction.actionId}`}
          items={[data.lastAction.note || '선택한 행 데이터가 에이전트에 전달되었습니다.']}
        />
      )}
    </div>
  );
}
