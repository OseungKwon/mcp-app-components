import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runCommand } from './run-command.js';

test('runCommand captures stdout, stderr and a non-zero exit code', async () => {
  const res = await runCommand('echo hi; echo oops 1>&2; exit 3');
  assert.equal(res.exitCode, 3);
  assert.equal(res.stdout, 'hi\n');
  assert.equal(res.stderr, 'oops\n');
  assert.equal(res.timedOut, false);
  assert.equal(res.truncated, false);
});

test('runCommand timeout kills the whole process group, including background children', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-command-'));
  const marker = path.join(dir, 'late.txt');
  try {
    const res = await runCommand(`(sleep 1; echo late > "${marker}") & sleep 10`, { timeoutMs: 200 });
    assert.equal(res.timedOut, true);
    assert.ok(res.durationMs < 3000, `took ${res.durationMs}ms`);
    // 백그라운드 자식이 살아 있었다면 1초 뒤 파일을 만든다
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(fs.existsSync(marker), false, '시간 제한 후에도 하위 프로세스가 남아 있음');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runCommand truncates large output without killing the process', async () => {
  const res = await runCommand('head -c 50000 /dev/zero | tr "\\0" x; echo; echo done 1>&2', { maxOutputChars: 1000 });
  assert.equal(res.exitCode, 0);
  assert.equal(res.truncated, true);
  assert.ok(res.stdout.startsWith('x'.repeat(1000)));
  assert.ok(res.stdout.includes('chars truncated'));
  assert.equal(res.stderr, 'done\n');
});

test('runCommand reports a spawn error instead of throwing', async () => {
  const res = await runCommand('true', { cwd: '/nonexistent-dir-for-run-command-test' });
  assert.ok(res.spawnError);
  assert.equal(res.exitCode, null);
});
