import React from 'react';
import type { Provenance } from '../bridge/useAgentUiBridge.js';
import { uiPick, type UiLocale } from '../i18n.js';

function getLabel(provenance: Provenance, locale: UiLocale): string {
  switch (provenance) {
    case 'verified':
      return uiPick(locale, 'Verified', '검증됨');
    case 'derived':
      return uiPick(locale, 'Derived', '규칙 도출');
    case 'estimated':
      return uiPick(locale, 'Estimated', '추정치');
    case 'unavailable':
      return uiPick(locale, 'Unavailable', '확인 불가');
  }
}

export function ProvenanceBadge({
  provenance,
  sourceLabel,
  locale = 'en',
}: {
  provenance: Provenance;
  sourceLabel?: string;
  locale?: UiLocale;
}) {
  const label = getLabel(provenance, locale);
  return (
    <span className={`ui-badge ui-badge-${provenance}`} title={sourceLabel ?? label}>
      {label}
      {sourceLabel ? ` · ${sourceLabel}` : ''}
    </span>
  );
}
