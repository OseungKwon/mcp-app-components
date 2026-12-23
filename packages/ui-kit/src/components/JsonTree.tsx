import React, { useState } from 'react';
import { uiPick, type UiLocale } from '../i18n.js';

function JsonNode({ name, value, path, locale }: { name?: string; value: unknown; path: string; locale: UiLocale }) {
  const [open, setOpen] = useState(path === '$' || path.split('.').length <= 2);

  if (value === null || typeof value !== 'object') {
    const color =
      typeof value === 'string'
        ? 'var(--ui-ok)'
        : typeof value === 'number'
          ? 'var(--ui-accent)'
          : typeof value === 'boolean'
            ? 'var(--ui-warn)'
            : 'var(--ui-muted)';
    return (
      <div className="ui-mono" style={{ paddingLeft: 14, fontSize: 12 }}>
        {name !== undefined && <span style={{ color: 'var(--ui-text)' }}>{name}: </span>}
        <span style={{ color }}>{JSON.stringify(value)}</span>
        <button
          type="button"
          onClick={() => void navigator.clipboard?.writeText(String(value))}
          title={`${uiPick(locale, 'Copy', '복사')}: ${path}`}
          style={{
            marginLeft: 6,
            fontSize: 10,
            border: 'none',
            background: 'transparent',
            color: 'var(--ui-muted)',
            cursor: 'pointer',
          }}
        >
          {uiPick(locale, 'Copy', '복사')}
        </button>
      </div>
    );
  }

  const isArr = Array.isArray(value);
  const entries = isArr
    ? value.map((v, i) => [String(i), v] as const)
    : Object.entries(value as Record<string, unknown>);

  return (
    <div style={{ paddingLeft: path === '$' ? 0 : 14 }}>
      <div
        className="ui-mono"
        style={{ cursor: 'pointer', fontSize: 12, userSelect: 'none' }}
        onClick={() => setOpen((o) => !o)}
      >
        <span style={{ display: 'inline-block', width: 12, color: 'var(--ui-muted)' }}>
          {open ? '▾' : '▸'}
        </span>
        {name !== undefined && <span>{name}: </span>}
        <span style={{ color: 'var(--ui-muted)' }}>
          {isArr ? `Array(${entries.length})` : `Object{${entries.length}}`}
        </span>
      </div>
      {open &&
        entries.map(([k, v]) => (
          <JsonNode key={k} name={k} value={v} path={isArr ? `${path}[${k}]` : `${path}.${k}`} locale={locale} />
        ))}
    </div>
  );
}

export function JsonTree({ data, locale = 'en' }: { data: unknown; locale?: UiLocale }) {
  return (
    <div
      style={{
        padding: 10,
        border: '1px solid var(--ui-border)',
        borderRadius: 6,
        background: 'var(--ui-bg)',
        overflow: 'auto',
      }}
    >
      <JsonNode value={data} path="$" locale={locale} />
    </div>
  );
}
