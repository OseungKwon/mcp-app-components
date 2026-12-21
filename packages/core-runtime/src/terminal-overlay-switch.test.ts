import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { OVERLAY_BLOCK_BEGIN, renderOverlayBlock, stripOverlayBlock } from './terminal-overlay-switch.js';
import { createAgentUiRuntimeServer } from './server.js';

process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY = '1';

const USER_RC = '# 사용자 설정\nexport PATH="$HOME/bin:$PATH"\nalias ll="ls -l"\n';

async function connect(rcFile: string, answer: 'accept' | 'decline') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-overlay-home-'));
  const prev = { home: process.env.MCP_APP_COMPONENTS_HOME, rc: process.env.MCP_APP_COMPONENTS_SHELL_RC, shell: process.env.SHELL };
  process.env.MCP_APP_COMPONENTS_HOME = home;
  process.env.MCP_APP_COMPONENTS_SHELL_RC = rcFile;
  process.env.SHELL = '/bin/zsh';
  const runtime = createAgentUiRuntimeServer([]);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'cli', version: '1' }, { capabilities: { elicitation: { form: {} } } as never });
  const prompts: string[] = [];
  client.setRequestHandler(ElicitRequestSchema, async (req) => {
    prompts.push(req.params.message);
    return { action: answer };
  });
  await Promise.all([runtime.server.connect(st), client.connect(ct)]);
  const call = async (args: Record<string, unknown>) => {
    const res = (await client.callTool({ name: 'terminal_overlay', arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    return { text: res.content[0]?.text ?? '', isError: !!res.isError };
  };
  return {
    call,
    home,
    prompts,
    close: async () => {
      await client.close();
      await runtime.server.close();
      fs.rmSync(home, { recursive: true, force: true });
      for (const [k, v] of [['MCP_APP_COMPONENTS_HOME', prev.home], ['MCP_APP_COMPONENTS_SHELL_RC', prev.rc], ['SHELL', prev.shell]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    },
  };
}

test('terminal_overlay: enable adds only the marked block (with backup), disable restores the file byte-for-byte', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-overlay-rc-'));
  const rc = path.join(dir, '.zshrc');
  fs.writeFileSync(rc, USER_RC);
  const host = await connect(rc, 'accept');
  try {
    const on = await host.call({ action: 'enable', commands: ['claude'] });
    assert.equal(on.isError, false, on.text);
    const after = fs.readFileSync(rc, 'utf-8');
    assert.ok(after.startsWith(USER_RC), '사용자 내용은 그대로 앞에 남아야 한다');
    assert.ok(after.includes(OVERLAY_BLOCK_BEGIN) && after.includes('claude() {'));
    assert.ok(host.prompts[0]?.includes('.zshrc'), '승인 창에 바꿀 파일이 보여야 한다');
    const backups = fs.readdirSync(path.join(host.home, '.backups', 'shell'));
    assert.equal(fs.readFileSync(path.join(host.home, '.backups', 'shell', backups[0]!), 'utf-8'), USER_RC);

    const again = await host.call({ action: 'enable', commands: ['claude'] });
    assert.ok(again.text.includes('이미 켜져'), again.text);

    const off = await host.call({ action: 'disable' });
    assert.equal(off.isError, false, off.text);
    assert.equal(fs.readFileSync(rc, 'utf-8'), USER_RC, '끄면 원래 파일과 똑같아야 한다');

    const offAgain = await host.call({ action: 'disable' });
    assert.ok(offAgain.text.includes('이미 꺼져'), offAgain.text);
  } finally {
    await host.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('terminal_overlay: declining leaves the file untouched', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-overlay-rc-'));
  const rc = path.join(dir, '.zshrc');
  fs.writeFileSync(rc, USER_RC);
  const host = await connect(rc, 'decline');
  try {
    await host.call({ action: 'enable' });
    assert.equal(fs.readFileSync(rc, 'utf-8'), USER_RC);
  } finally {
    await host.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('overlay block: falls back to the plain command when the wrapper is missing, skipped, or already active', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-overlay-sh-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'fakecli'), '#!/bin/sh\necho "plain $*"\n', { mode: 0o755 });
  const wrapper = path.join(dir, 'wrapper.js');
  fs.writeFileSync(wrapper, 'console.log("wrapped " + process.argv.slice(2).join(" "))');
  const run = (cli: string, env: Record<string, string> = {}) => {
    const script = `${renderOverlayBlock('bash', ['fakecli'], process.execPath, cli)}\nfakecli a b`;
    return execFileSync('bash', ['-c', script], { env: { PATH: `${bin}:${process.env.PATH}`, ...env }, encoding: 'utf-8' }).trim();
  };
  try {
    assert.equal(run(wrapper), 'wrapped -- fakecli a b');
    assert.equal(run(path.join(dir, 'missing.js')), 'plain a b', '래퍼 파일이 없으면 원래 명령');
    assert.equal(run(wrapper, { AGENT_UI_OVERLAY_SKIP: '1' }), 'plain a b', '한 번 건너뛰기');
    assert.equal(run(wrapper, { AGENT_UI_OVERLAY_SOCK: '/tmp/x.sock' }), 'plain a b', '이미 래퍼 안이면 다시 감싸지 않음');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('stripOverlayBlock refuses unmatched markers instead of guessing', () => {
  assert.throws(() => stripOverlayBlock(`${OVERLAY_BLOCK_BEGIN}\nfoo\n`), /짝이 맞지 않아/);
  assert.deepEqual(stripOverlayBlock(USER_RC), { text: USER_RC, block: null });
});
