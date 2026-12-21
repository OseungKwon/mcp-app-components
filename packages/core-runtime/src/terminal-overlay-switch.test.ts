import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { OVERLAY_BLOCK_BEGIN, renderOverlayBlock, resetTerminalOverlayOffer, stripOverlayBlock } from './terminal-overlay-switch.js';
import { createAgentUiRuntimeServer } from './server.js';

process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY = '1';

const USER_RC = '# 사용자 설정\nexport PATH="$HOME/bin:$PATH"\nalias ll="ls -l"\n';

async function connect(rcFile: string, answer: 'accept' | 'decline', clientName = 'cli', caps: Record<string, unknown> = { elicitation: { form: {} } }, home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-overlay-home-'))) {
  const prev = { home: process.env.MCP_APP_COMPONENTS_HOME, rc: process.env.MCP_APP_COMPONENTS_SHELL_RC, shell: process.env.SHELL };
  process.env.MCP_APP_COMPONENTS_HOME = home;
  process.env.MCP_APP_COMPONENTS_SHELL_RC = rcFile;
  process.env.SHELL = '/bin/zsh';
  const runtime = createAgentUiRuntimeServer([]);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: clientName, version: '1' }, { capabilities: caps as never });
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
  const view = async () => {
    const res = (await client.callTool({ name: 'view', arguments: { title: '내일 할 일', blocks: [{ type: 'callout', body: '확인' }] } })) as {
      content: Array<{ text: string }>;
      structuredContent?: { notice?: string };
    };
    return `${res.content[0]?.text ?? ''}\n[notice] ${res.structuredContent?.notice ?? ''}`;
  };
  return {
    call,
    view,
    home,
    prompts,
    close: async (keepHome = false) => {
      await client.close();
      await runtime.server.close();
      if (!keepHome) fs.rmSync(home, { recursive: true, force: true });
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

test('card use in a terminal CLI asks once (Elicitation) to turn on the full-screen view; accept enables it and keeps config', async () => {
  resetTerminalOverlayOffer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-overlay-rc-'));
  const rc = path.join(dir, '.zshrc');
  fs.writeFileSync(rc, USER_RC);
  const host = await connect(rc, 'accept', 'claude-code');
  fs.writeFileSync(path.join(host.home, 'config.json'), JSON.stringify({ enabled: ['release-check'] }));
  try {
    const first = await host.view();
    assert.equal(host.prompts.length, 1, '카드를 쓰는 그 자리에서 한 번 물어야 한다');
    assert.ok(host.prompts[0]!.startsWith('카드를 터미널 전체 화면으로 보시겠어요?'), host.prompts[0]);
    assert.ok(fs.readFileSync(rc, 'utf-8').includes('claude() {'), 'Accept 하면 바로 켜진다');
    assert.ok(first.includes('╭─') && first.includes('사용자가 켬'), '카드와 함께 모델에게 결과를 알린다');
    assert.ok(first.includes('[notice] 터미널 전체 화면 보기: 이 서버가'), 'structuredContent만 읽는 호스트에도 알린다');
    const cfg = JSON.parse(fs.readFileSync(path.join(host.home, 'config.json'), 'utf-8'));
    assert.deepEqual(cfg.enabled, ['release-check'], '켜 둔 컴포넌트 목록은 그대로');
    assert.equal(cfg.terminalOverlay.offer, 'accepted');

    await host.view();
    assert.equal(host.prompts.length, 1, '두 번째 카드에서는 묻지 않는다');
  } finally {
    await host.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('declining is remembered across restarts; GUI hosts and unknown CLIs are never asked', async () => {
  resetTerminalOverlayOffer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-overlay-rc-'));
  const rc = path.join(dir, '.zshrc');
  fs.writeFileSync(rc, USER_RC);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-overlay-home-'));
  try {
    const a = await connect(rc, 'decline', 'claude-code', undefined, home);
    await a.view();
    assert.equal(a.prompts.length, 1);
    await a.close(true);
    assert.equal(fs.readFileSync(rc, 'utf-8'), USER_RC);

    resetTerminalOverlayOffer(); // 서버를 다시 띄운 것과 같다
    const b = await connect(rc, 'accept', 'claude-code', undefined, home);
    await b.view();
    assert.equal(b.prompts.length, 0, '거절은 다시 묻지 않는다');
    await b.close();

    resetTerminalOverlayOffer();
    const gui = await connect(rc, 'accept', 'claude-code', {
      elicitation: { form: {} },
      extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } },
    });
    await gui.view();
    assert.equal(gui.prompts.length, 0, '화면 있는 호스트에는 묻지 않는다');
    await gui.close();

    resetTerminalOverlayOffer();
    const unknown = await connect(rc, 'accept', 'some-cli');
    await unknown.view();
    assert.equal(unknown.prompts.length, 0, '감쌀 명령을 모르는 클라이언트에는 묻지 않는다');
    await unknown.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('terminal hosts get the drawn card in structuredContent.terminalCard too; GUI hosts do not', async () => {
  resetTerminalOverlayOffer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-overlay-rc-'));
  const rc = path.join(dir, '.zshrc');
  try {
    for (const [label, caps, expectCard] of [
      ['cli', { elicitation: { form: {} } }, true],
      ['gui', { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } }, false],
    ] as const) {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-card-home-'));
      const prevHome = process.env.MCP_APP_COMPONENTS_HOME;
      process.env.MCP_APP_COMPONENTS_HOME = home;
      const runtime = createAgentUiRuntimeServer([]);
      const [ct, st] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 'some-cli', version: '1' }, { capabilities: caps as never });
      await Promise.all([runtime.server.connect(st), client.connect(ct)]);
      const out = (await client.callTool({ name: 'view', arguments: { title: '표', blocks: [{ type: 'table', columns: ['항목'], rows: [['가']] }] } })) as {
        structuredContent?: { terminalCard?: string };
      };
      if (expectCard) assert.ok(out.structuredContent?.terminalCard?.includes('╭─ [INFO] 표'), `${label}: ${JSON.stringify(out.structuredContent)}`);
      else assert.equal(out.structuredContent?.terminalCard, undefined, label);
      await client.close();
      await runtime.server.close();
      fs.rmSync(home, { recursive: true, force: true });
      if (prevHome === undefined) delete process.env.MCP_APP_COMPONENTS_HOME;
      else process.env.MCP_APP_COMPONENTS_HOME = prevHome;
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
