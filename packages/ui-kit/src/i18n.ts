import type { UiLocale } from '@agent-ui/core-runtime/protocol';

export type { UiLocale };

export function resolveUiLocale(envelopeLocale?: UiLocale): UiLocale {
  if (envelopeLocale === 'ko' || envelopeLocale === 'en') return envelopeLocale;
  if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ko')) {
    return 'ko';
  }
  return 'en';
}

export function uiPick<T>(locale: UiLocale, en: T, ko: T): T {
  return locale === 'ko' ? ko : en;
}
