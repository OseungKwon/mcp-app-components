import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { inspectComponentCatalog, mutateComponentCatalog } from './component-catalog.js';
import {
  DEFAULT_COMPONENTS_DIR,
  loadComponentsFromDisk,
  prepareUserHome,
  resolveComponentDirs,
  resolveConfigPath,
  resolveEnabledComponents,
} from './component-loader.js';
import { createAgentUiRuntimeServer } from './server.js';
import type { AnyComponentDefinition } from './types.js';

process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY = '1';

// 빌드 없이 TS로 쓴 factory 컴포넌트 (런타임이 넘겨준 z · defineComponent만 사용, node_modules 불필요)
const HELLO_TS = `
export default ({ z, defineComponent }: any) =>
  defineComponent({
    id: 'hello-card',
    title: 'Hello Card',
    description: '이름을 받아 인사 카드를 보여 줍니다.',
    inputSchema: z.object({ name: z.string(), sessionId: z.string().optional() }),
    toUiDocument: (ctx: any) =>
      ctx.uiPayload
        ? { title: 'Hello ' + ctx.uiPayload.name, status: 'info', blocks: [{ type: 'kv', items: [{ key: 'name', value: ctx.uiPayload.name }] }] }
        : null,
  });
`;

// 빌드 없이 JS로 쓴 executor (kit.runCommand로 실행, 전용 UI 없음)
const RUNNER_MJS = (label: string) => `
export default ({ z, defineComponent, runCommand }) =>
  defineComponent({
    id: 'echo-runner',
    title: 'Echo Runner ${label}',
    description: '문구를 echo 합니다.',
    inputSchema: z.object({ text: z.string() }),
    prepare: async (input) => ({
      normalized: input,
      requiresApproval: true,
      reviewCard: {
        commandPreview: 'echo ' + input.text,
        sideEffects: { value: ['표준 출력만 사용'], provenance: 'derived' },
        risk: { level: 'low', reasons: ['읽기 전용'] },
      },
    }),
    execute: async (normalized) => {
      const res = await runCommand('echo ' + JSON.stringify(normalized.text));
      return { summary: { exitCode: res.exitCode }, uiPayload: { stdout: res.stdout } };
    },
    toUiDocument: (ctx) =>
      ctx.uiPayload ? { title: 'Echo 결과', blocks: [{ type: 'code', content: ctx.uiPayload.stdout }] } : null,
  });
`;

function makeTempLayout() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-app-ext-'));
  const home = path.join(root, 'home');
  const shared = path.join(root, 'shared');
  const write = (base: string, id: string, file: string, content: string) => {
    fs.mkdirSync(path.join(base, id), { recursive: true });
    fs.writeFileSync(path.join(base, id, file), content);
  };
  return {
    root,
    home,
    userDir: path.join(home, 'components'),
    shared,
    write,
    configPath: path.join(root, 'mcp-app-components.json'),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function connectGui(components: AnyComponentDefinition[]) {
  const runtime = createAgentUiRuntimeServer(components);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client(
    { name: 'test-gui', version: '1.0.0' },
    { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [RESOURCE_MIME_TYPE] } } } as never },
  );
  await Promise.all([runtime.server.connect(st), client.connect(ct)]);
  return {
    client,
    close: async () => {
      await client.close();
      await runtime.server.close();
    },
  };
}

test('resolveComponentDirs orders PATH entries, then the user folder, then built-in, without duplicates', () => {
  const dirs = resolveComponentDirs({
    MCP_APP_COMPONENTS_PATH: ['/tmp/a', '/tmp/b', '/tmp/a'].join(path.delimiter),
    MCP_APP_COMPONENTS_HOME: '/tmp/home',
  });
  assert.deepEqual(dirs, [
    { dir: path.resolve('/tmp/a'), source: 'path' },
    { dir: path.resolve('/tmp/b'), source: 'path' },
    { dir: path.resolve('/tmp/home/components'), source: 'user' },
    { dir: DEFAULT_COMPONENTS_DIR, source: 'builtin' },
  ]);

  const homeDefault = resolveComponentDirs({ MCP_APP_COMPONENTS_HOME: '~/custom-home' });
  assert.equal(homeDefault[0]?.dir, path.join(os.homedir(), 'custom-home', 'components'));
});

test('a build-less TS factory component in the user folder loads and renders through universal-view', async () => {
  const t = makeTempLayout();
  t.write(t.userDir, 'hello-card', 'manifest.ts', HELLO_TS);
  try {
    await withEnv({ MCP_APP_COMPONENTS_HOME: t.home, MCP_APP_COMPONENTS_PATH: undefined }, async () => {
      const components = await loadComponentsFromDisk({ enabledIds: ['hello-card'] });
      assert.deepEqual(components.map((c) => c.id), ['hello-card']);
      assert.equal(components[0]?.uiEntryPath, undefined);

      const gui = await connectGui(components);
      try {
        const res = await gui.client.callTool({ name: 'hello_card', arguments: { name: 'Kim' } });
        const payload = (res._meta as { agentUiPayload: { uiPayload: { document?: { title: string } } } }).agentUiPayload
          .uiPayload;
        // 전용 UI가 없으므로 universal-view가 그릴 문서가 uiPayload.document에 실린다
        assert.equal(payload.document?.title, 'Hello Kim');
      } finally {
        await gui.close();
      }
    });
  } finally {
    t.cleanup();
  }
});

test('a build-less JS executor without its own UI can be approved from the GUI and uses kit.runCommand', async () => {
  const t = makeTempLayout();
  t.write(t.userDir, 'echo-runner', 'manifest.mjs', RUNNER_MJS('user'));
  try {
    await withEnv({ MCP_APP_COMPONENTS_HOME: t.home, MCP_APP_COMPONENTS_PATH: undefined }, async () => {
      const components = await loadComponentsFromDisk({ enabledIds: ['echo-runner'] });
      const gui = await connectGui(components);
      try {
        const pending = await gui.client.callTool({ name: 'echo_runner', arguments: { text: 'hi-from-outside' } });
        const plan = (pending._meta as { agentUiPayload: { pendingPlan: { planId: string; planHash: string } } })
          .agentUiPayload.pendingPlan;
        assert.ok(plan.planHash.startsWith('hmac-sha256:'));

        const done = await gui.client.callTool({ name: 'approve_action_plan', arguments: plan });
        const doc = (done._meta as { agentUiPayload: { uiPayload: { document: { blocks: Array<{ content: string }> } } } })
          .agentUiPayload.uiPayload.document;
        assert.ok(doc.blocks[0]?.content.includes('hi-from-outside'));
      } finally {
        await gui.close();
      }
    });
  } finally {
    t.cleanup();
  }
});

test('the same id in MCP_APP_COMPONENTS_PATH shadows the user folder; broken or mismatched manifests are skipped', async () => {
  const t = makeTempLayout();
  t.write(t.shared, 'echo-runner', 'manifest.mjs', RUNNER_MJS('shared'));
  t.write(t.userDir, 'echo-runner', 'manifest.mjs', RUNNER_MJS('user'));
  t.write(t.userDir, 'broken-card', 'manifest.mjs', 'export default () => { throw new Error("boom"); };');
  t.write(t.userDir, 'wrong-id', 'manifest.mjs', RUNNER_MJS('x'));
  try {
    await withEnv({ MCP_APP_COMPONENTS_HOME: t.home, MCP_APP_COMPONENTS_PATH: t.shared }, async () => {
      const components = await loadComponentsFromDisk({ enabledIds: ['echo-runner', 'broken-card', 'wrong-id'] });
      assert.deepEqual(components.map((c) => c.title), ['Echo Runner shared']);
    });
  } finally {
    t.cleanup();
  }
});

test('Settings catalog lists external components with their source, and only deletes from the user folder', async () => {
  const t = makeTempLayout();
  t.write(t.shared, 'echo-runner', 'manifest.mjs', RUNNER_MJS('shared'));
  t.write(t.userDir, 'hello-card', 'manifest.ts', HELLO_TS);
  try {
    await withEnv({ MCP_APP_COMPONENTS_HOME: t.home, MCP_APP_COMPONENTS_PATH: t.shared }, async () => {
      const catalog = await inspectComponentCatalog({ configPath: t.configPath });
      const hello = catalog.items.find((i) => i.id === 'hello-card');
      const runner = catalog.items.find((i) => i.id === 'echo-runner');
      assert.equal(hello?.source, 'user');
      assert.equal(hello?.uiMode, 'universal');
      assert.equal(hello?.built, true);
      assert.equal(runner?.source, 'path');
      assert.equal(runner?.mode, 'executor');

      await mutateComponentCatalog({ action: 'enable', componentId: 'hello-card', configPath: t.configPath });
      assert.deepEqual(JSON.parse(fs.readFileSync(t.configPath, 'utf-8')).enabled, ['hello-card']);

      await assert.rejects(
        mutateComponentCatalog({ action: 'delete', componentId: 'echo-runner', configPath: t.configPath }),
        /공유 폴더/,
      );
      assert.ok(fs.existsSync(path.join(t.shared, 'echo-runner')));

      await mutateComponentCatalog({ action: 'delete', componentId: 'hello-card', configPath: t.configPath });
      assert.equal(fs.existsSync(path.join(t.userDir, 'hello-card')), false);
    });
  } finally {
    t.cleanup();
  }
});

test('create:component --dir scaffolds build-less presenter and executor manifests that load and run', async () => {
  const t = makeTempLayout();
  const script = path.resolve(DEFAULT_COMPONENTS_DIR, '..', '..', 'scripts', 'create-component.mjs');
  try {
    execFileSync(process.execPath, [script, 'item-picker', '--dir', t.shared], { stdio: 'pipe' });
    execFileSync(process.execPath, [script, 'task-runner', '--dir', t.shared, '--mode', 'executor'], { stdio: 'pipe' });
    assert.deepEqual(fs.readdirSync(path.join(t.shared, 'task-runner')), ['manifest.ts']);

    await withEnv({ MCP_APP_COMPONENTS_HOME: t.home, MCP_APP_COMPONENTS_PATH: t.shared }, async () => {
      const components = await loadComponentsFromDisk({ enabledIds: ['item-picker', 'task-runner'] });
      assert.deepEqual(components.map((c) => c.id), ['item-picker', 'task-runner']);

      const gui = await connectGui(components);
      try {
        const picked = await gui.client.callTool({
          name: 'item_picker',
          arguments: { items: [{ id: 'a', label: 'Alpha' }] },
        });
        const doc = (picked._meta as { agentUiPayload: { uiPayload: { document: { blocks: Array<{ type: string }> } } } })
          .agentUiPayload.uiPayload.document;
        assert.deepEqual(doc.blocks.map((b) => b.type), ['table', 'actions']);

        // 입력값에 셸 문법이 있어도 작은따옴표로 감싸 그대로 출력된다
        const pending = await gui.client.callTool({ name: 'task_runner', arguments: { target: "it's $(whoami)" } });
        const plan = (pending._meta as { agentUiPayload: { pendingPlan: { planId: string; planHash: string } } })
          .agentUiPayload.pendingPlan;
        const done = await gui.client.callTool({ name: 'approve_action_plan', arguments: plan });
        const out = (done._meta as { agentUiPayload: { uiPayload: { stdout: string } } }).agentUiPayload.uiPayload.stdout;
        assert.equal(out, "작업 대상: it's $(whoami)\n");
      } finally {
        await gui.close();
      }
    });
  } finally {
    t.cleanup();
  }
});

test('editing an external .ts or .mjs manifest is picked up on the next (cache-busted) load', async () => {
  const t = makeTempLayout();
  t.write(t.userDir, 'hello-card', 'manifest.ts', HELLO_TS);
  t.write(t.userDir, 'echo-runner', 'manifest.mjs', RUNNER_MJS('v1'));
  try {
    await withEnv({ MCP_APP_COMPONENTS_HOME: t.home, MCP_APP_COMPONENTS_PATH: undefined }, async () => {
      const ids = ['hello-card', 'echo-runner'];
      const first = await loadComponentsFromDisk({ enabledIds: ids, cacheBust: true });
      assert.deepEqual(first.map((c) => c.title).sort(), ['Echo Runner v1', 'Hello Card']);

      fs.writeFileSync(path.join(t.userDir, 'hello-card', 'manifest.ts'), HELLO_TS.replace("'Hello Card'", "'Hello Card v2'"));
      const mjsPath = path.join(t.userDir, 'echo-runner', 'manifest.mjs');
      fs.writeFileSync(mjsPath, RUNNER_MJS('v2'));
      const future = new Date(Date.now() + 5_000);
      fs.utimesSync(mjsPath, future, future);

      const second = await loadComponentsFromDisk({ enabledIds: ids, cacheBust: true });
      assert.deepEqual(second.map((c) => c.title).sort(), ['Echo Runner v2', 'Hello Card v2']);
    });
  } finally {
    t.cleanup();
  }
});

test('unchanged external manifests are reused instead of re-imported (no memory growth on repeated catalog opens)', async () => {
  const t = makeTempLayout();
  t.write(t.userDir, 'hello-card', 'manifest.ts', HELLO_TS);
  try {
    await withEnv({ MCP_APP_COMPONENTS_HOME: t.home, MCP_APP_COMPONENTS_PATH: undefined }, async () => {
      const [first] = await loadComponentsFromDisk({ enabledIds: ['hello-card'], cacheBust: true });
      const [second] = await loadComponentsFromDisk({ enabledIds: ['hello-card'], cacheBust: true });
      assert.equal(first, second, '수정 시각이 같으면 같은 정의 객체를 재사용해야 한다');

      const manifestPath = path.join(t.userDir, 'hello-card', 'manifest.ts');
      fs.writeFileSync(manifestPath, HELLO_TS.replace("'Hello Card'", "'Hello Card v2'"));
      const future = new Date(Date.now() + 10_000);
      fs.utimesSync(manifestPath, future, future);
      const [third] = await loadComponentsFromDisk({ enabledIds: ['hello-card'], cacheBust: true });
      assert.notEqual(third, first);
      assert.equal(third?.title, 'Hello Card v2');
    });
  } finally {
    t.cleanup();
  }
});

test('enabled list lives in the user home and is migrated once from the legacy repo-root file', async () => {
  const t = makeTempLayout();
  const legacy = path.join(t.root, 'legacy', 'mcp-app-components.json');
  fs.mkdirSync(path.dirname(legacy), { recursive: true });
  fs.writeFileSync(legacy, JSON.stringify({ enabled: ['command-reviewer'] }));
  try {
    const env = { MCP_APP_COMPONENTS_HOME: t.home } as NodeJS.ProcessEnv;
    assert.equal(resolveConfigPath(env), path.join(t.home, 'config.json'));
    assert.equal(resolveConfigPath({ ...env, MCP_APP_COMPONENTS_CONFIG: '/x/y.json' }), '/x/y.json');

    const first = await prepareUserHome(env, legacy);
    assert.equal(first.migratedFrom, legacy);
    assert.ok(fs.statSync(t.userDir).isDirectory(), '사용자 컴포넌트 폴더를 미리 만들어 감시 대상이 되게 한다');
    assert.deepEqual(await resolveEnabledComponents({ argv: [], env }), ['command-reviewer']);

    // 이미 옮겨 온 뒤에는 사용자 폴더의 설정이 기준이고, 예전 파일로 덮어쓰지 않는다
    fs.writeFileSync(path.join(t.home, 'config.json'), JSON.stringify({ enabled: [] }));
    const second = await prepareUserHome(env, legacy);
    assert.equal(second.migratedFrom, undefined);
    assert.deepEqual(await resolveEnabledComponents({ argv: [], env }), []);
  } finally {
    t.cleanup();
  }
});
