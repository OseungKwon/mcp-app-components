import type { UiLocale } from './protocol.js';

export type { UiLocale };

const KO_RE = /^ko(?:\b|[_-])/i;
const EN_RE = /^en(?:\b|[_-])/i;

/**
 * Resolve the runtime UI locale.
 * Priority: MCP_APP_COMPONENTS_LANG -> LC_ALL / LC_MESSAGES / LANG -> 'en'.
 */
export function resolveLocale(env: NodeJS.ProcessEnv = process.env): UiLocale {
  const explicit = env.MCP_APP_COMPONENTS_LANG?.trim();
  if (explicit) {
    if (KO_RE.test(explicit)) return 'ko';
    if (EN_RE.test(explicit)) return 'en';
  }
  const sys = (env.LC_ALL || env.LC_MESSAGES || env.LANG || '').trim();
  if (sys && KO_RE.test(sys)) return 'ko';
  return 'en';
}

export function getLocale(): UiLocale {
  return resolveLocale(process.env);
}

export function pick<T>(en: T, ko: T, locale: UiLocale = getLocale()): T {
  return locale === 'ko' ? ko : en;
}
