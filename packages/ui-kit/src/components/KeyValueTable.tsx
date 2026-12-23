import React from 'react';
import { uiPick, type UiLocale } from '../i18n.js';

export interface KeyValueRow {
  key: string;
  value: string;
  enabled: boolean;
  masked?: boolean;
  secretRefId?: string;
}

export function KeyValueTable({
  rows,
  readOnly = false,
  onChange,
  locale = 'en',
}: {
  rows: KeyValueRow[];
  readOnly?: boolean;
  onChange?: (next: KeyValueRow[]) => void;
  locale?: UiLocale;
}) {
  const update = (idx: number, patch: Partial<KeyValueRow>) => {
    if (!onChange) return;
    onChange(rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {rows.map((row, idx) => (
        <div
          key={idx}
          style={{
            display: 'grid',
            gridTemplateColumns: readOnly ? '180px 1fr' : '24px 160px 1fr auto',
            gap: 6,
            alignItems: 'center',
          }}
        >
          {!readOnly && (
            <input
              type="checkbox"
              checked={row.enabled}
              onChange={(e) => update(idx, { enabled: e.target.checked })}
            />
          )}
          <input
            className="ui-input"
            value={row.key}
            readOnly={readOnly}
            placeholder="Key"
            onChange={(e) => update(idx, { key: e.target.value })}
          />
          <input
            className="ui-input"
            value={row.masked ? '••••••••' : row.value}
            readOnly={readOnly || row.masked}
            placeholder="Value"
            onChange={(e) => update(idx, { value: e.target.value, masked: false, secretRefId: undefined })}
          />
          {!readOnly && (
            <button
              type="button"
              className="ui-btn"
              onClick={() => onChange?.(rows.filter((_, i) => i !== idx))}
            >
              {uiPick(locale, 'Delete', '삭제')}
            </button>
          )}
        </div>
      ))}
      {!readOnly && (
        <div>
          <button
            type="button"
            className="ui-btn"
            onClick={() => onChange?.([...rows, { key: '', value: '', enabled: true }])}
          >
            {uiPick(locale, '+ Add row', '+ 행 추가')}
          </button>
        </div>
      )}
    </div>
  );
}
