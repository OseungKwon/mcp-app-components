import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { ActionPlanStore, computePlanHash } from './action-plan-store.js';
import { detectEnabledOverride } from './component-loader.js';
import { classifyIpAddress, safeFetch, validateUrlProtocol } from './security/network-guard.js';
import { SecretVault } from './security/secret-vault.js';
import { SessionStore } from './session-store.js';

test('SecretVault enforces Origin binding and revokes on scheme downgrade', () => {
  const vault = new SecretVault();
  const handle = vault.forSession('s1');
  const ref = handle.store({
    key: 'Authorization',
    value: 'Bearer super-secret-token',
    scopeOrigin: 'https://api.example.com',
  });

  // 동일 origin 허용
  assert.equal(handle.resolve(ref, 'https://api.example.com/v1/users'), 'Bearer super-secret-token');

  // 마스킹 확인
  assert.equal(handle.maskText('header=Bearer super-secret-token'), `header={{${ref}}}`);

  // 스킴 다운그레이드(https → http) 시 즉시 차단 & 폐기
  assert.equal(handle.resolve(ref, 'http://api.example.com/v1/users'), null);
  assert.equal(handle.resolve(ref, 'https://api.example.com/v1/users'), null);
});

test('SecretVault expires entries after TTL and prunes empty session buckets', () => {
  let fakeNow = 1000;
  const vault = new SecretVault(5000, 10, () => fakeNow);
  const handle = vault.forSession('s-ttl');
  const ref = handle.store({ key: 'X-API-Key', value: 'secret-1234', scopeOrigin: 'https://a.test' });
  assert.equal(handle.resolve(ref, 'https://a.test'), 'secret-1234');
  assert.equal(vault.activeSessionCount, 1);
  fakeNow = 7000;
  assert.equal(handle.resolve(ref, 'https://a.test'), null);
  assert.equal(vault.activeSessionCount, 0);
});

test('ActionPlanStore enforces CAS single execution and planHash verification', () => {
  const store = new ActionPlanStore();
  const plan = store.create({
    componentId: 'aws-cli-reviewer',
    sessionId: 's1',
    normalized: { service: 'ec2', action: 'TerminateInstances', instanceId: 'i-123' },
    reviewCard: {
      commandPreview: 'aws ec2 terminate-instances --instance-ids i-123',
      sideEffects: { value: ['인스턴스 i-123 종료'], provenance: 'verified' },
      rollback: { value: null, provenance: 'unavailable' },
      risk: { level: 'critical', reasons: ['영구 종료 작업'] },
    },
  });

  // 해시 불일치 차단
  assert.throws(
    () => store.consumeForExecution(plan.planId, 'sha256:tampered'),
    /해시/,
  );

  // 서명 키 없이 공개 코드로 재계산한 해시도 차단 (모델이 해시를 만들어 내는 경우)
  assert.ok(plan.planHash.startsWith('hmac-sha256:'));
  assert.throws(
    () => store.consumeForExecution(plan.planId, computePlanHash(plan.componentId, plan.normalized)),
    /해시/,
  );

  // 정상 1회 실행
  const consumed = store.consumeForExecution(plan.planId, plan.planHash);
  assert.equal(consumed.status, 'executed');

  // 중복 실행 차단
  assert.throws(
    () => store.consumeForExecution(plan.planId, plan.planHash),
    /중복 실행/,
  );
});

test('ActionPlanStore blocks execution after cancel', () => {
  const store = new ActionPlanStore();
  const plan = store.create({
    componentId: 'curl-viewer',
    sessionId: 's2',
    normalized: { method: 'DELETE', url: 'https://api.example.com/1' },
    reviewCard: {
      commandPreview: 'DELETE https://api.example.com/1',
      sideEffects: { value: ['리소스 삭제'], provenance: 'derived' },
      risk: { level: 'high', reasons: ['상태 변경 메서드'] },
    },
  });
  store.cancel(plan.planId, '사용자 거부');
  assert.throws(() => store.consumeForExecution(plan.planId, plan.planHash), /취소/);
});

test('network-guard classifies metadata, IPv4-mapped IPv6, and private ranges properly', () => {
  assert.equal(classifyIpAddress('169.254.169.254'), 'hard_blocked');
  assert.equal(classifyIpAddress('::ffff:169.254.169.254'), 'hard_blocked');
  assert.equal(classifyIpAddress('100.100.100.200'), 'hard_blocked');
  assert.equal(classifyIpAddress('0.0.0.0'), 'hard_blocked');
  assert.equal(classifyIpAddress('fd00:ec2::254'), 'hard_blocked');

  assert.equal(classifyIpAddress('127.0.0.1'), 'private_requires_approval');
  assert.equal(classifyIpAddress('::ffff:127.0.0.1'), 'private_requires_approval');
  assert.equal(classifyIpAddress('::1'), 'private_requires_approval');
  assert.equal(classifyIpAddress('10.0.0.5'), 'private_requires_approval');
  assert.equal(classifyIpAddress('172.16.1.1'), 'private_requires_approval');
  assert.equal(classifyIpAddress('192.168.1.10'), 'private_requires_approval');
  assert.equal(classifyIpAddress('100.64.0.1'), 'private_requires_approval');
  assert.equal(classifyIpAddress('fc00::1'), 'private_requires_approval');

  assert.equal(classifyIpAddress('93.184.216.34'), 'public');
  assert.throws(() => validateUrlProtocol('file:///etc/passwd'), /프로토콜/);
  assert.throws(() => validateUrlProtocol('gopher://127.0.0.1:6379'), /프로토콜/);
});

test('safeFetch rejects loopback without approval and truncates large responses', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('A'.repeat(2048));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}/test`;

  try {
    await assert.rejects(
      () =>
        safeFetch(url, {
          method: 'GET',
          headers: [],
          followRedirects: false,
          allowPrivateApproved: false,
        }),
      /승인 필요/,
    );

    const res = await safeFetch(url, {
      method: 'GET',
      headers: [],
      followRedirects: false,
      allowPrivateApproved: true,
      maxBodyBytes: 512,
    });
    assert.equal(res.status, 200);
    assert.equal(res.isTruncated, true);
    assert.equal(res.bodyText.length, 512);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('SessionStore uses composite key (componentId, sessionId)', () => {
  const store = new SessionStore();
  store.save({ componentId: 'curl-viewer', sessionId: 'shared', status: 'completed', summary: { a: 1 } });
  store.save({ componentId: 'aws-cli-reviewer', sessionId: 'shared', status: 'pending_approval', summary: { b: 2 } });

  assert.deepEqual(store.get('curl-viewer', 'shared')?.summary, { a: 1 });
  assert.deepEqual(store.get('aws-cli-reviewer', 'shared')?.summary, { b: 2 });
});

test('resolveEnabledComponents defaults to opt-in empty and respects CLI/env/config', async () => {
  const { resolveEnabledComponents } = await import('./component-loader.js');
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-app-components-cfg-'));
  const missingConfig = path.join(tmpDir, 'missing.json');
  const validConfig = path.join(tmpDir, 'mcp-app-components.json');
  await fs.writeFile(validConfig, JSON.stringify({ enabled: ['curl-viewer', 'pr-reviewer'] }), 'utf-8');

  try {
    assert.deepEqual(await resolveEnabledComponents({ argv: [], env: {}, configPath: missingConfig }), []);
    assert.deepEqual(
      await resolveEnabledComponents({ argv: [], env: {}, configPath: validConfig }),
      ['curl-viewer', 'pr-reviewer'],
    );
    assert.deepEqual(
      await resolveEnabledComponents({ argv: ['--with', 'sql-result-viewer'], env: {}, configPath: validConfig }),
      ['sql-result-viewer'],
    );
    assert.equal(await resolveEnabledComponents({ argv: ['--all'], env: {}, configPath: missingConfig }), 'all');
    assert.deepEqual(
      await resolveEnabledComponents({ argv: [], env: { MCP_APP_COMPONENTS: 'aws-cli-reviewer' }, configPath: missingConfig }),
      ['aws-cli-reviewer'],
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('inspectComponentCatalog returns previews and mutateComponentCatalog protects builtin presets', async () => {
  const { inspectComponentCatalog, mutateComponentCatalog } = await import('./component-catalog.js');
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-app-catalog-'));
  const configPath = path.join(tmpDir, 'mcp-app-components.json');

  try {
    const initial = await inspectComponentCatalog({ configPath });
    assert.ok(initial.totalCount >= 1);
    const cmdItem = initial.items.find((it) => it.id === 'command-reviewer');
    assert.ok(cmdItem);
    assert.equal(cmdItem.builtin, true);
    assert.ok(cmdItem.previewDocument.blocks.length > 0);
    assert.ok(cmdItem.previewTerminalCard.includes('Command Reviewer'));

    await mutateComponentCatalog({ action: 'enable', componentId: 'command-reviewer', configPath });
    const afterEnable = await inspectComponentCatalog({ configPath });
    assert.equal(afterEnable.items.find((it) => it.id === 'command-reviewer')?.enabled, true);

    await assert.rejects(
      () => mutateComponentCatalog({ action: 'delete', componentId: 'command-reviewer', configPath }),
      /내장 프리셋/,
    );

    await mutateComponentCatalog({ action: 'disable', componentId: 'command-reviewer', configPath });
    const afterDisable = await inspectComponentCatalog({ configPath });
    assert.equal(afterDisable.items.find((it) => it.id === 'command-reviewer')?.enabled, false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('detectEnabledOverride reports when CLI args or env pin the enabled component list', () => {
  assert.equal(detectEnabledOverride(['--with', 'command-reviewer'], {}), 'cli');
  assert.equal(detectEnabledOverride(['--with=command-reviewer'], {}), 'cli');
  assert.equal(detectEnabledOverride(['--all'], {}), 'cli');
  assert.equal(detectEnabledOverride([], { MCP_APP_COMPONENTS: 'command-reviewer' }), 'env');
  assert.equal(detectEnabledOverride([], { MCP_APP_COMPONENTS: '  ' }), null);
  assert.equal(detectEnabledOverride([], {}), null);
});
