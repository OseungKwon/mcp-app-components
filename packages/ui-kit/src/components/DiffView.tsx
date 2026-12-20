import React from 'react';

export function DiffView({ diff }: { diff: string }) {
  const lines = diff.split('\n');
  return (
    <pre
      className="ui-mono"
      style={{
        margin: 0,
        padding: '8px 10px',
        borderRadius: 6,
        background: 'var(--ui-bg)',
        border: '1px solid var(--ui-border)',
        overflowX: 'auto',
        fontSize: 12,
      }}
    >
      {lines.map((line, idx) => {
        let color = 'var(--ui-text)';
        let background = 'transparent';
        if (line.startsWith('+')) {
          color = 'var(--ui-ok)';
          background = 'var(--ui-ok-bg)';
        } else if (line.startsWith('-')) {
          color = 'var(--ui-danger)';
          background = 'var(--ui-danger-bg)';
        }
        return (
          <div key={idx} style={{ color, background, padding: '0 4px' }}>
            {line || ' '}
          </div>
        );
      })}
    </pre>
  );
}
