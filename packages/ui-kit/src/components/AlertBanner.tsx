import React from 'react';

export function AlertBanner({
  tone = 'warning',
  title,
  items,
}: {
  tone?: 'warning' | 'danger' | 'info';
  title?: string;
  items: string[];
}) {
  if (items.length === 0) return null;
  const bg =
    tone === 'danger' ? 'var(--ui-danger-bg)' : tone === 'warning' ? 'var(--ui-warn-bg)' : 'var(--ui-surface-2)';
  const color =
    tone === 'danger' ? 'var(--ui-danger)' : tone === 'warning' ? 'var(--ui-warn)' : 'var(--ui-text)';

  return (
    <div
      style={{
        background: bg,
        color,
        border: `1px solid ${color}`,
        borderRadius: 8,
        padding: '8px 12px',
        fontSize: 12,
      }}
    >
      {title && <div style={{ fontWeight: 700, marginBottom: 4 }}>{title}</div>}
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
