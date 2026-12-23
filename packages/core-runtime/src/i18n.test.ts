import assert from 'node:assert/strict';
import test from 'node:test';
import { formatApprovalTerminalCard, formatElicitationPrompt } from './adapters/terminal-card.js';
import { buildApprovalSummary, findServerFacts } from './component-studio.js';
import { resolveLocale } from './i18n.js';

function withLang<T>(lang: string | undefined, fn: () => T): T {
  const prev = process.env.MCP_APP_COMPONENTS_LANG;
  if (lang === undefined) delete process.env.MCP_APP_COMPONENTS_LANG;
  else process.env.MCP_APP_COMPONENTS_LANG = lang;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.MCP_APP_COMPONENTS_LANG;
    else process.env.MCP_APP_COMPONENTS_LANG = prev;
  }
}

test('resolveLocale honors MCP_APP_COMPONENTS_LANG and falls back to system locale / en', () => {
  assert.equal(resolveLocale({}), 'en');
  assert.equal(resolveLocale({ LANG: 'C.UTF-8' }), 'en');
  assert.equal(resolveLocale({ LANG: 'ko_KR.UTF-8' }), 'ko');
  assert.equal(resolveLocale({ LC_ALL: 'ko_KR.UTF-8', LANG: 'en_US.UTF-8' }), 'ko');
  assert.equal(resolveLocale({ MCP_APP_COMPONENTS_LANG: 'en', LANG: 'ko_KR.UTF-8' }), 'en');
  assert.equal(resolveLocale({ MCP_APP_COMPONENTS_LANG: 'ko', LANG: 'en_US.UTF-8' }), 'ko');
});

test('terminal approval card and elicitation prompt render in en and ko', () => {
  const params = {
    title: 'Command Reviewer',
    planId: 'plan_1',
    planHash: 'hmac-sha256:abcdef0123456789',
    expiresAt: '2026-12-24T01:00:00.000Z',
    reviewCard: {
      commandPreview: 'helm upgrade api ./chart -n prod',
      risk: { level: 'high' as const, reasons: ['Changes production workload'] },
      sideEffects: { value: ['Restarts pods'], provenance: 'derived' as const },
      rollback: { value: 'helm rollback api 0 -n prod', provenance: 'derived' as const },
      summary: {
        headline: 'Upgrade api',
        explanation: 'Roll out api v2.',
        check: { status: 'unchecked' as const, text: 'Static check' },
      },
    },
  };

  const enCard = withLang('en', () => formatApprovalTerminalCard(params));
  assert.ok(enCard.includes('Approval pending'));
  assert.ok(enCard.includes('AI explanation'));
  assert.ok(enCard.includes('Server check'));
  assert.ok(enCard.includes('Rollback command'));

  const koCard = withLang('ko', () => formatApprovalTerminalCard(params));
  assert.ok(koCard.includes('사용자 승인 대기'));
  assert.ok(koCard.includes('AI 설명'));
  assert.ok(koCard.includes('서버 확인'));
  assert.ok(koCard.includes('롤백 명령'));

  const enPrompt = withLang('en', () => formatElicitationPrompt(params));
  assert.ok(enPrompt.includes('Approving runs once'));
  assert.ok(enPrompt.includes('Changes:'));

  const koPrompt = withLang('ko', () => formatElicitationPrompt(params));
  assert.ok(koPrompt.includes('승인 시 1회 실행'));
  assert.ok(koPrompt.includes('변경:'));
});

test('buildApprovalSummary renders English and Korean summaries cleanly', () => {
  const facts = withLang('en', () => findServerFacts('export default () => ({});'));
  const enSummary = withLang('en', () => buildApprovalSummary('Display only card.', facts));
  assert.equal(enSummary.check.status, 'match');
  assert.ok(enSummary.check.text.includes('No shell commands'));

  const koSummary = withLang('ko', () => buildApprovalSummary('화면만 보여주는 카드예요.', facts));
  assert.equal(koSummary.check.status, 'match');
  assert.ok(koSummary.check.text.includes('명령 실행'));
});
