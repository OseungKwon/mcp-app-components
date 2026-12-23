import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatApprovalTerminalCard,
  formatElicitationPrompt,
  renderTerminalCard,
  renderUiDocumentCard,
} from './adapters/terminal-card.js';
import { parseUiDocument } from './ui-document.js';

process.env.MCP_APP_COMPONENTS_LANG = 'ko';

test('renderTerminalCard renders open-right Unicode box and strips ANSI escapes', () => {
  const card = renderTerminalCard({
    header: '\u001b[31m[HIGH]\u001b[0m 테스트 카드',
    meta: [{ label: '계획 ID', value: 'plan_123' }],
    sections: [
      {
        title: '명령',
        badge: '[규칙 도출]',
        lines: ['$ echo "hello"', '둘째 줄'],
      },
    ],
    footer: ['안내 문구'],
  });

  assert.ok(card.startsWith('╭─ [HIGH] 테스트 카드'));
  assert.ok(card.includes('│ 계획 ID: plan_123'));
  assert.ok(card.includes('├─ 명령 [규칙 도출]'));
  assert.ok(card.includes('│ $ echo "hello"'));
  assert.ok(card.includes('│ 안내 문구'));
  assert.ok(card.endsWith('─'));
  assert.equal(/\u001b\[/.test(card), false, 'raw ANSI escape sequences must be stripped');
});

test('formatApprovalTerminalCard includes provenance badges, diff, rollback, and cost', () => {
  const card = formatApprovalTerminalCard({
    title: 'AWS CLI Reviewer',
    planId: 'plan_abc',
    planHash: 'sha256:0123456789abcdef0123456789abcdef',
    expiresAt: '2026-12-20T05:00:00.000Z',
    reviewCard: {
      commandPreview: 'aws ec2 stop-instances --region ap-northeast-2 --target i-0test',
      sideEffects: {
        value: ['인스턴스 중지', '워크로드 중단 가능'],
        provenance: 'derived',
      },
      diff: {
        value: '- state: running\n+ state: stopped',
        provenance: 'estimated',
      },
      rollback: {
        value: 'aws ec2 start-instances --region ap-northeast-2 --target i-0test',
        provenance: 'derived',
      },
      costEstimate: {
        value: 'EBS 비용 유지',
        provenance: 'unavailable',
      },
      risk: {
        level: 'high',
        reasons: ['프로덕션 영향 가능'],
      },
    },
  });

  assert.ok(card.includes('[HIGH] AWS CLI Reviewer · 사용자 승인 대기'));
  assert.ok(card.includes('사이드이펙트 [규칙 도출]'));
  assert.ok(card.includes('변경 미리보기 (Diff) [추정치]'));
  assert.ok(card.includes('- state: running'));
  assert.ok(card.includes('롤백 명령 [규칙 도출]'));
  assert.ok(card.includes('$ aws ec2 start-instances'));
  assert.ok(card.includes('예상 비용 [확인 불가]'));

  const prompt = formatElicitationPrompt({
    title: 'AWS CLI Reviewer',
    planId: 'plan_abc',
    planHash: 'sha256:0123456789abcdef',
    expiresAt: '2026-12-20T05:00:00.000Z',
    reviewCard: {
      commandPreview: 'aws ec2 stop-instances',
      sideEffects: { value: ['중지'], provenance: 'derived' },
      risk: { level: 'high', reasons: ['주의'] },
    },
  });
  assert.ok(prompt.includes('plan_abc'));
  assert.ok(prompt.includes('승인 시 1회 실행'));
  assert.equal(prompt.includes('╭─'), false, 'elicitation prompt should avoid box borders');
  assert.equal(prompt.includes('ctrl+o'), false, 'elicitation prompt should avoid host-specific shortcuts');
});

test('renderUiDocumentCard formats chart sparklines, kv masking, table, code, diff, and callout', () => {
  const card = renderUiDocumentCard(
    {
      title: 'Datadog · checkout-api APM',
      subtitle: 'last 1h · prod',
      status: 'warn',
      tags: [{ label: 'datadog', tone: 'purple' }],
      meta: [{ key: 'Service', value: 'checkout-api' }],
      blocks: [
        {
          type: 'chart',
          title: 'apm/latency_ms',
          unit: 'ms',
          series: [{ label: 'p99', color: 'red', values: [120, 240, 380, 340] }],
        },
        {
          type: 'kv',
          title: 'SLI',
          items: [
            { key: 'Error Rate', value: '2.4%', tone: 'error' },
            { key: 'API Key', value: 'secret-val', masked: true },
          ],
        },
        {
          type: 'table',
          title: 'Endpoints',
          columns: ['Path', 'P99'],
          rows: [['/checkout', '380ms']],
        },
        {
          type: 'code',
          title: 'Logs',
          language: 'log',
          content: 'ERROR pool exhausted',
        },
        {
          type: 'diff',
          title: 'Config Diff',
          lines: ['- max_pool: 20', '+ max_pool: 50'],
        },
        {
          type: 'callout',
          tone: 'warn',
          title: '권장 조치',
          body: 'DB 커넥션 풀 증설 검토',
        },
      ],
    },
    'sess_dd_01',
  );

  assert.ok(card.includes('**[WARN] ▲ Datadog · checkout-api APM**'));
  assert.ok(card.includes('apm/latency_ms [ms]'));
  assert.ok(card.includes('last=340 ms'));
  assert.ok(/[\u2800-\u28ff]/.test(card), 'chart should render Braille characters');
  assert.ok(card.includes('| API Key | •••••••• |'));
  assert.equal(card.includes('secret-val'), false);
  assert.ok(card.includes('Endpoints [1 rows]'));
  assert.ok(card.includes('/checkout'));
  assert.ok(card.includes('ERROR pool exhausted'));
  assert.ok(card.includes('+ max_pool: 50'));
  assert.ok(card.includes('권장 조치 [WARN]'));
  assert.equal(/[🟢🔴🟡]/.test(card), false, 'must not include color emojis');
});

test('parseUiDocument infers block types automatically when type is omitted', () => {
  const doc = parseUiDocument({
    title: 'Datadog · checkout-api APM',
    status: 'warn',
    blocks: [
      { title: 'APM Alert', tone: 'warn', body: 'p99 latency spike detected' },
      { title: 'apm/latency_ms', unit: 'ms', series: [{ label: 'p99', color: 'red', values: [310, 420] }] },
      { title: 'SLI', items: [{ key: 'Error Rate', value: '2.1%', tone: 'error' }] },
      { title: 'Endpoints', columns: ['Path', 'P99'], rows: [['/confirm', '420ms']] },
      { title: 'Logs', language: 'log', content: 'ERROR timeout' },
      {
        title: 'Quick Actions',
        buttons: [{ id: 'restart_pod', label: 'Pod 재시작', tone: 'danger', payload: { pod: 'checkout-1' } }],
      },
      {
        title: 'Scale Form',
        actionId: 'scale_replicas',
        fields: [{ name: 'replicas', label: 'Replicas', kind: 'select', options: ['2', '4', '6'], required: true }],
      },
    ],
  });

  assert.deepEqual(
    doc.blocks.map((b) => b.type),
    ['callout', 'chart', 'kv', 'table', 'code', 'actions', 'form'],
  );

  const card = renderUiDocumentCard(doc, 'sess_action_1');
  assert.ok(card.includes('Quick Actions [1 actions]'));
  assert.ok(card.includes('[Pod 재시작] (actionId: restart_pod)'));
  assert.ok(card.includes('Scale Form [form]'));
  assert.ok(card.includes('Replicas* (replicas: select) [2 | 4 | 6]'));
});

test('formatApprovalTerminalCard renders custom reviewCard.details blocks for terminal and elicitation parity', () => {
  const params = {
    title: 'AWS SG Approval',
    planId: 'plan_details',
    planHash: 'hmac-sha256:0123456789abcdef',
    expiresAt: '2026-12-21T10:00:00.000Z',
    reviewCard: {
      commandPreview: 'aws ec2 authorize-security-group-ingress --group-id sg-1 --port 443',
      sideEffects: { value: ['인바운드 443 허용'], provenance: 'derived' as const },
      risk: { level: 'high' as const, reasons: ['보안그룹 변경'] },
      details: [
        { type: 'kv' as const, title: '대상', items: [{ key: '계정', value: 'prod-123' }, { key: '리전', value: 'ap-northeast-2' }] },
        { type: 'table' as const, title: '영향 리소스', columns: ['ID', '이름'], rows: [['sg-1', 'web-alb']] },
      ],
    },
  };
  for (const text of [formatApprovalTerminalCard(params), formatElicitationPrompt(params)]) {
    assert.ok(text.includes('계정: prod-123'), text);
    assert.ok(text.includes('리전: ap-northeast-2'));
    assert.ok(text.includes('영향 리소스'));
    assert.ok(text.includes('web-alb'));
  }
});

test('elicitation prompt puts what runs, why it is risky and what changes in the first 3 lines (Claude Code shows only 3)', async () => {
  const { formatElicitationPrompt } = await import('./adapters/terminal-card.js');
  const text = formatElicitationPrompt({
    title: 'Deploy Card',
    planId: 'plan_1',
    planHash: 'hmac-sha256:abc',
    expiresAt: '2026-12-21T00:00:00.000Z',
    reviewCard: {
      commandPreview: 'helm upgrade api ./chart\n--namespace prod',
      sideEffects: { value: ['api 재배포'], provenance: 'derived' },
      risk: { level: 'high', reasons: ['운영 환경'] },
    },
  });
  const firstFour = text.split('\n').slice(0, 3).join('\n');
  assert.ok(firstFour.includes('[HIGH] Deploy Card — 실행: helm upgrade api ./chart · --namespace prod'));
  assert.ok(firstFour.includes('위험: 운영 환경'));
  assert.ok(firstFour.includes('변경: api 재배포'));
  assert.ok(text.includes('plan_1'), 'plan id is kept in the compact footer');
  assert.equal(text.includes('╭─'), false, 'elicitation prompt should avoid box borders');
  assert.equal(text.includes('ctrl+o'), false, 'elicitation prompt should avoid host-specific shortcuts');
});

test('approval card and prompt put the action title, impact and rollback before a long command', () => {
  const params = {
    title: 'Command Reviewer',
    planId: 'plan_order',
    planHash: 'hmac-sha256:abc',
    expiresAt: '2026-12-22T00:00:00.000Z',
    reviewCard: {
      commandPreview: `aws iam create-role ${'--x y '.repeat(40)}`,
      sideEffects: { value: ['영향 대상: IAM 역할 demo (신규)'], provenance: 'derived' as const },
      rollback: { value: 'aws iam delete-role --role-name demo', provenance: 'derived' as const },
      risk: { level: 'medium' as const, reasons: ['복합 셸 연산자'] },
      summary: {
        headline: '[2/4] 배포 역할 생성',
        explanation: '역할을 만든다. 권한은 demo 로만 묶는다.',
        check: { status: 'unchecked' as const, text: '복합 셸 연산자 · 롤백 있음 (에이전트 제공)' },
      },
    },
  };

  const card = formatApprovalTerminalCard(params);
  assert.ok(card.includes('[MEDIUM] [2/4] 배포 역할 생성 · 사용자 승인 대기'), 'terminal card header uses the action title');
  assert.ok(card.indexOf('사이드이펙트') < card.indexOf('원문 명령'));
  assert.ok(card.indexOf('롤백 명령') < card.indexOf('원문 명령'));

  const prompt = formatElicitationPrompt(params);
  const commandAt = prompt.indexOf('  $ aws iam create-role');
  assert.ok(prompt.split('\n')[0]?.includes('[2/4] 배포 역할 생성 — 역할을 만든다.'));
  for (const label of ['AI 설명:', '변경:', '영향 대상: IAM 역할 demo (신규)', '롤백: aws iam delete-role']) {
    const at = prompt.indexOf(label);
    assert.ok(at > 0 && at < commandAt, `${label} should come before the command`);
  }
});
