import React from 'react';
import type { Provenance } from '../bridge/useAgentUiBridge.js';

const LABEL: Record<Provenance, string> = {
  verified: '검증됨',
  derived: '규칙 도출',
  estimated: '추정치',
  unavailable: '확인 불가',
};

export function ProvenanceBadge({
  provenance,
  sourceLabel,
}: {
  provenance: Provenance;
  sourceLabel?: string;
}) {
  return (
    <span className={`ui-badge ui-badge-${provenance}`} title={sourceLabel ?? LABEL[provenance]}>
      {LABEL[provenance]}
      {sourceLabel ? ` · ${sourceLabel}` : ''}
    </span>
  );
}
