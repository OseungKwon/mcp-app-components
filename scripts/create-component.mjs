#!/usr/bin/env node
/**
 * 커스텀 컴포넌트 스캐폴딩 CLI
 * 사용법:
 *   npm run create:component -- <component-id> [--title "My Viewer"] [--mode presenter|executor]
 *   npm run create:component -- <component-id> --user          # ~/.mcp-app-components/components 에 빌드 없는 컴포넌트 생성
 *   npm run create:component -- <component-id> --dir <폴더>    # 지정 폴더(MCP_APP_COMPONENTS_PATH 등)에 생성
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function toTitleCase(kebab) {
  return kebab
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function parseArgs(argv) {
  let id = '';
  let title = '';
  let mode = 'presenter';
  let outDir = '';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--title' && argv[i + 1]) {
      title = argv[++i];
    } else if (arg === '--mode' && argv[i + 1]) {
      mode = argv[++i];
    } else if (arg === '--dir' && argv[i + 1]) {
      outDir = argv[++i];
    } else if (arg === '--user') {
      outDir = userComponentsDir();
    } else if (!arg.startsWith('--') && !id) {
      id = arg;
    }
  }

  return { id, title: title || (id ? toTitleCase(id) : ''), mode, outDir };
}

function expandHome(p) {
  return p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p;
}

function userComponentsDir() {
  const home = process.env.MCP_APP_COMPONENTS_HOME?.trim() || path.join(os.homedir(), '.mcp-app-components');
  return path.join(expandHome(home), 'components');
}

/**
 * 저장소 밖에 만드는 빌드 없는 컴포넌트. manifest.ts 한 파일뿐이며,
 * 런타임이 넘겨주는 kit(z · defineComponent · runCommand)만 쓰므로 node_modules · vite · tsconfig가 필요 없다.
 * 화면은 toUiDocument 블록을 GUI(universal-view) · TUI 오버레이 · 터미널 카드가 같은 모양으로 그린다.
 */
function buildExternalManifestSource(id, title, mode) {
  const header = `/**
 * ${title} (${mode}) — 빌드 없이 쓰는 컴포넌트
 * - 런타임이 넘겨주는 kit만 사용하므로 이 폴더에 node_modules가 필요 없습니다.
 * - 화면은 toUiDocument가 만든 블록을 GUI · TUI 오버레이 · 터미널 카드가 같은 모양으로 그립니다.
 * - 파일을 저장하면 실행 중인 서버가 다시 불러옵니다 (새 폴더를 처음 만든 경우에는 서버 재시작 필요).
 */
`;
  if (mode === 'executor') {
    return header + `
// 입력값을 셸 명령에 넣을 때는 반드시 작은따옴표로 감싼다 (명령 주입 방지)
const shellQuote = (value: string) => "'" + value.replace(/'/g, "'\\\\''") + "'";

export default ({ z, defineComponent, runCommand }: any) =>
  defineComponent({
    id: ${JSON.stringify(id)},
    title: ${JSON.stringify(title)},
    description: ${JSON.stringify(`${title} — 실행할 작업을 승인 카드로 보여 주고, 사용자가 승인하면 한 번 실행합니다.`)},
    inputSchema: z.object({
      target: z.string().describe('작업 대상'),
      sessionId: z.string().optional(),
    }),

    // 1단계: 부작용 없이 실행할 명령을 확정하고 승인 카드를 만든다
    prepare: async (input: any) => {
      // TODO: 실제로 실행할 명령으로 바꾸세요
      const command = 'echo ' + shellQuote('작업 대상: ' + input.target);
      return {
        normalized: { ...input, command },
        requiresApproval: true,
        reviewCard: {
          commandPreview: command,
          risk: { level: 'medium', reasons: ['상태를 바꿀 수 있는 작업입니다.'] },
          sideEffects: { value: [input.target + ' 변경'], provenance: 'estimated' },
          // 승인 판단에 필요한 추가 정보 (모든 호스트에 같은 블록으로 표시)
          details: [{ type: 'kv', title: '대상', items: [{ key: 'target', value: input.target }] }],
        },
      };
    },

    // 2단계: 사용자가 승인한 뒤 정확히 한 번 실행된다 (prepare에서 확정한 명령만 실행)
    execute: async (normalized: any) => {
      const res = await runCommand(normalized.command, { timeoutMs: 30_000 });
      return {
        summary: { exitCode: res.exitCode, timedOut: res.timedOut },
        uiPayload: { stdout: res.stdout, stderr: res.stderr, exitCode: res.exitCode },
      };
    },

    toUiDocument: (ctx: any) => {
      const p = ctx.uiPayload;
      if (!p) return null;
      return {
        title: ${JSON.stringify(`${title} 실행 결과`)},
        status: p.exitCode === 0 ? 'ok' : 'error',
        blocks: [
          { type: 'code', title: 'stdout', content: p.stdout || '(출력 없음)' },
          ...(p.stderr ? [{ type: 'code', title: 'stderr', content: p.stderr }] : []),
        ],
      };
    },
  });
`;
  }
  return header + `
export default ({ z, defineComponent }: any) =>
  defineComponent({
    id: ${JSON.stringify(id)},
    title: ${JSON.stringify(title)},
    description: ${JSON.stringify(`${title} — 에이전트가 넘긴 항목을 보여 주고, 사용자가 고른 결과를 돌려줍니다.`)},
    inputSchema: z.object({
      heading: z.string().optional().describe('화면 제목'),
      items: z
        .array(z.object({ id: z.string(), label: z.string(), detail: z.string().optional() }))
        .default([])
        .describe('보여 줄 항목'),
      sessionId: z.string().optional(),
    }),

    toUiDocument: (ctx: any) => {
      const p = ctx.uiPayload;
      if (!p) return null;
      return {
        title: p.heading || ${JSON.stringify(title)},
        status: 'info',
        blocks: [
          {
            type: 'table',
            title: '항목',
            columns: ['ID', 'Label', 'Detail'],
            rows: p.items.map((it: any) => [it.id, it.label, it.detail ?? '']),
          },
          // 버튼을 누르면 submit_ui_action으로 고른 항목이 에이전트에 전달된다
          { type: 'actions', buttons: p.items.slice(0, 5).map((it: any) => ({ id: 'pick:' + it.id, label: it.label })) },
        ],
      };
    },
  });
`;
}

async function createExternalComponent({ id, title, mode, outDir }) {
  const baseDir = path.resolve(expandHome(outDir));
  const targetDir = path.join(baseDir, id);
  try {
    await fs.access(targetDir);
    console.error(`이미 존재하는 컴포넌트 디렉터리입니다: ${targetDir}`);
    process.exit(1);
  } catch {
    // ok — does not exist
  }
  await fs.mkdir(targetDir, { recursive: true });
  await fs.writeFile(path.join(targetDir, 'manifest.ts'), buildExternalManifestSource(id, title, mode), 'utf-8');

  const inSearchPath =
    baseDir === path.resolve(userComponentsDir()) ||
    (process.env.MCP_APP_COMPONENTS_PATH ?? '')
      .split(path.delimiter)
      .filter(Boolean)
      .some((p) => path.resolve(expandHome(p.trim())) === baseDir);

  console.log(`\n[create-component] 생성 완료: ${path.join(targetDir, 'manifest.ts')} (mode=${mode}, 빌드 불필요)`);
  console.log('다음 단계:');
  console.log(`  1. manifest.ts 수정`);
  if (!inSearchPath) {
    console.log(`  2. MCP 서버 설정의 env에 MCP_APP_COMPONENTS_PATH=${baseDir} 추가`);
  }
  console.log(`  ${inSearchPath ? 2 : 3}. npm run add:component -- ${id}`);
  console.log(`  ${inSearchPath ? 3 : 4}. MCP 호스트에서 ${id.replace(/-/g, '_')} 도구 사용`);
}

function buildManifestSource(id, title, mode) {
  if (mode === 'executor') {
    return `import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ComponentDefinition } from '@agent-ui/core-runtime';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const inputSchema = z.object({
  target: z.string().min(1).optional().describe('실행 대상 식별자'),
  params: z.record(z.string(), z.unknown()).default({}),
  sessionId: z.string().optional(),
});

type Input = z.infer<typeof inputSchema>;
interface Normalized {
  target: string;
  params: Record<string, unknown>;
}
interface Summary {
  target: string;
  ok: boolean;
  message: string;
}
interface UiPayload {
  target: string;
  params: Record<string, unknown>;
  executedAt: string;
  output: string;
}

const component: ComponentDefinition<Input, Normalized, Summary, UiPayload> = {
  id: '${id}',
  title: '${title}',
  description: '${title} 커스텀 실행 컴포넌트 (승인 게이트 포함).',
  inputSchema,
  uiEntryPath: path.join(__dirname, '..', 'dist', 'index.html'),
  emptyLaunchHint: '${title}가 열렸습니다. 에이전트에 작업을 요청하면 승인 카드가 표시됩니다.',
  isEmptyInput: (input) => !input.target,
  prepare: async (input) => {
    if (!input.target) throw new Error('target은 필수입니다.');
    const normalized: Normalized = { target: input.target, params: input.params };
    return {
      normalized,
      requiresApproval: true,
      reviewCard: {
        commandPreview: \`${id} --target \${normalized.target}\`,
        sideEffects: {
          value: [\`대상(\${normalized.target})에 작업을 수행합니다.\`],
          provenance: 'derived',
        },
        risk: { level: 'medium', reasons: ['상태 변경 작업은 사용자 승인이 필요합니다.'] },
      },
    };
  },
  execute: async (normalized) => {
    // TODO: 실제 API / SDK 실행 로직 구현
    return {
      summary: { target: normalized.target, ok: true, message: '실행 완료' },
      uiPayload: {
        target: normalized.target,
        params: normalized.params,
        executedAt: new Date().toISOString(),
        output: \`[OK] \${normalized.target} 처리 완료\`,
      },
    };
  },
  toUiDocument: (ctx) => {
    if (!ctx.uiPayload) return null;
    return {
      title: '${title}',
      subtitle: ctx.uiPayload.target,
      status: 'ok',
      blocks: [
        {
          type: 'kv',
          title: '실행 결과',
          items: [
            { key: 'Target', value: ctx.uiPayload.target, tone: 'ok' },
            { key: 'Executed At', value: ctx.uiPayload.executedAt },
            { key: 'Output', value: ctx.uiPayload.output },
          ],
        },
      ],
    };
  },
};

export default component;
`;
  }

  // presenter (Data-In -> UI Interaction -> Action-Out) 기본 모드
  return `import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ComponentDefinition } from '@agent-ui/core-runtime';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * 다른 MCP/CLI/스킬에서 조회한 데이터를 받아 시각화하고,
 * 사용자의 선택/입력 결과(submit_ui_action)를 다음 도구로 체이닝하는 Presenter 컴포넌트.
 */
const inputSchema = z.object({
  heading: z.string().optional().describe('화면 상단 제목'),
  items: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        detail: z.string().optional(),
        status: z.enum(['ok', 'warn', 'error', 'info']).optional(),
      }),
    )
    .optional()
    .describe('표시 및 선택할 항목 목록'),
  sessionId: z.string().optional(),
});

type Input = z.infer<typeof inputSchema>;
type UiPayload = Input;
interface Summary {
  title: string;
  mode: string;
}

const component: ComponentDefinition<Input, Input, Summary, UiPayload> = {
  id: '${id}',
  title: '${title}',
  description: '${title} 커스텀 UI 컴포넌트 (외부 도구 데이터를 받아 시각화하고 사용자 선택 결과를 반환합니다).',
  inputSchema,
  uiEntryPath: path.join(__dirname, '..', 'dist', 'index.html'),
  emptyLaunchHint: '${title}가 열렸습니다. 에이전트가 데이터를 전달하면 여기에 표시됩니다.',
  isEmptyInput: (input) => !input.heading && (!input.items || input.items.length === 0),
  // prepare / execute 생략 시 Presenter(Data-In) 모드로 입력이 UI 페이로드로 그대로 전달됩니다.
  toUiDocument: (ctx) => {
    const payload = ctx.uiPayload;
    if (!payload) return null;
    const items = payload.items ?? [];
    return {
      title: payload.heading || '${title}',
      status: 'info',
      blocks: [
        {
          type: 'table',
          title: '항목 목록',
          columns: ['ID', 'Label', 'Detail', 'Status'],
          rows: items.map((it) => [it.id, it.label, it.detail ?? '', it.status ?? 'info']),
        },
      ],
    };
  },
};

export default component;
`;
}

function buildAppSource(id, title, mode) {
  if (mode === 'executor') {
    return `import { AlertBanner, ApprovalBar, useAgentUiBridge } from '@agent-ui/ui-kit';
import React from 'react';

interface Summary {
  target: string;
  ok: boolean;
  message: string;
}

interface UiPayload {
  target: string;
  executedAt: string;
  output: string;
}

export default function App() {
  const { data, busy, error, syncedMessage, client, runAction } = useAgentUiBridge<Summary, UiPayload>('${id}');

  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: 14 }}>${title}</strong>
        {syncedMessage && <span className="ui-badge ui-badge-derived">{syncedMessage}</span>}
      </div>

      {error && <AlertBanner tone="danger" title="오류" items={[error]} />}

      {data?.pendingPlan && (
        <ApprovalBar
          planId={data.pendingPlan.planId}
          planHash={data.pendingPlan.planHash}
          expiresAt={data.pendingPlan.expiresAt}
          reviewCard={data.pendingPlan.reviewCard}
          busy={busy}
          onApprove={(planId, planHash) =>
            void runAction(() => client.approvePlan(planId, planHash), \`승인 계획(\${planId})이 실행되었습니다.\`)
          }
          onCancel={(planId) =>
            void runAction(() => client.cancelPlan(planId, '사용자가 취소했습니다.'), \`승인 계획(\${planId})이 취소되었습니다.\`)
          }
        />
      )}

      {data?.uiPayload && (
        <div className="ui-card" style={{ padding: 10 }}>
          <div style={{ fontSize: 11, color: 'var(--ui-muted)', marginBottom: 4 }}>
            실행 결과 ({data.uiPayload.executedAt})
          </div>
          <pre className="ui-mono" style={{ margin: 0, fontSize: 12, whiteSpace: 'pre-wrap' }}>
            {data.uiPayload.output}
          </pre>
        </div>
      )}
    </div>
  );
}
`;
  }

  return `import { AlertBanner, useAgentUiBridge } from '@agent-ui/ui-kit';
import React, { useState } from 'react';

interface Item {
  id: string;
  label: string;
  detail?: string;
  status?: 'ok' | 'warn' | 'error' | 'info';
}

interface UiPayload {
  heading?: string;
  items?: Item[];
}

export default function App() {
  const { data, busy, error, syncedMessage, submitAction } = useAgentUiBridge<unknown, UiPayload>('${id}');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const items = data?.uiPayload?.items ?? [];

  const toggle = (itemId: string) => {
    setSelectedIds((prev) => (prev.includes(itemId) ? prev.filter((x) => x !== itemId) : [...prev, itemId]));
  };

  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: 14 }}>{data?.uiPayload?.heading || '${title}'}</strong>
        {syncedMessage && <span className="ui-badge ui-badge-derived">{syncedMessage}</span>}
      </div>

      {error && <AlertBanner tone="danger" title="오류" items={[error]} />}

      {items.length === 0 ? (
        <div className="ui-card" style={{ padding: 12, color: 'var(--ui-muted)', fontSize: 12 }}>
          에이전트가 데이터를 전달하면 여기에 항목이 표시됩니다.
        </div>
      ) : (
        <div className="ui-card" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {items.map((item) => {
            const checked = selectedIds.includes(item.id);
            return (
              <label
                key={item.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '6px 8px',
                  borderRadius: 6,
                  border: '1px solid var(--ui-border)',
                  cursor: 'pointer',
                }}
              >
                <input type="checkbox" checked={checked} onChange={() => toggle(item.id)} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{item.label}</div>
                  {item.detail && <div style={{ fontSize: 11, color: 'var(--ui-muted)' }}>{item.detail}</div>}
                </div>
                {item.status && <span className="ui-badge">{item.status}</span>}
              </label>
            );
          })}

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
            <button
              type="button"
              className="ui-btn ui-btn-primary"
              disabled={busy || selectedIds.length === 0}
              onClick={() =>
                void submitAction(
                  'select_items',
                  { selectedIds },
                  \`\${selectedIds.length}개 항목을 선택했습니다.\`,
                )
              }
            >
              {busy ? '전송 중…' : \`선택 항목 에이전트에 전달 (\${selectedIds.length})\`}
            </button>
          </div>
        </div>
      )}

      {data?.lastAction && (
        <AlertBanner
          tone="info"
          title={\`마지막 액션: \${data.lastAction.actionId}\`}
          items={[JSON.stringify(data.lastAction.payload ?? {})]}
        />
      )}
    </div>
  );
}
`;
}

async function main() {
  const { id, title, mode, outDir } = parseArgs(process.argv.slice(2));
  if (!id || !/^[a-z][a-z0-9-]{1,40}$/.test(id)) {
    console.error('사용법: npm run create:component -- <kebab-case-id> [--title "표시 이름"] [--mode presenter|executor]');
    process.exit(1);
  }
  if (mode !== 'presenter' && mode !== 'executor') {
    console.error('--mode 는 presenter 또는 executor 만 지원합니다.');
    process.exit(1);
  }

  if (outDir) {
    await createExternalComponent({ id, title, mode, outDir });
    return;
  }

  const targetDir = path.join(rootDir, 'packages', 'components', id);
  const viewDir = path.join(targetDir, 'view');

  try {
    await fs.access(targetDir);
    console.error(`이미 존재하는 컴포넌트 디렉터리입니다: ${targetDir}`);
    process.exit(1);
  } catch {
    // ok — does not exist
  }

  await fs.mkdir(viewDir, { recursive: true });

  const files = {
    'package.json': JSON.stringify(
      {
        name: `@agent-ui/${id}`,
        version: '0.1.0',
        type: 'module',
        main: './dist-server/manifest.js',
        exports: {
          '.': {
            import: './dist-server/manifest.js',
          },
        },
        scripts: {
          'build:ui': 'vite build',
          'build:server':
            'esbuild manifest.ts --bundle --platform=node --format=esm --target=node20 --packages=external --sourcemap --outfile=dist-server/manifest.js',
          build: 'npm run build:ui && npm run build:server',
          typecheck: 'tsc -p tsconfig.json --noEmit',
        },
        dependencies: {
          '@agent-ui/core-runtime': '0.1.0',
          '@agent-ui/ui-kit': '0.1.0',
          react: '^19.0.0',
          'react-dom': '^19.0.0',
          zod: '^3.24.0',
        },
        devDependencies: {
          '@types/node': '^22.10.0',
          '@types/react': '^19.0.0',
          '@types/react-dom': '^19.0.0',
          '@vitejs/plugin-react': '^4.3.4',
          typescript: '^5.7.0',
          vite: '^6.0.0',
          'vite-plugin-singlefile': '^2.0.3',
        },
      },
      null,
      2,
    ) + '\n',
    'tsconfig.json': JSON.stringify(
      {
        extends: '../../../tsconfig.base.json',
        compilerOptions: {
          lib: ['ES2022', 'DOM', 'DOM.Iterable'],
          jsx: 'react-jsx',
          noEmit: true,
        },
        include: ['*.ts', 'view/**/*.ts', 'view/**/*.tsx'],
      },
      null,
      2,
    ) + '\n',
    'vite.config.ts': `import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    minify: 'esbuild',
  },
});
`,
    'index.html': `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/view/main.tsx"></script>
  </body>
</html>
`,
    'view/main.tsx': `import '@agent-ui/ui-kit/styles.css';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
`,
    'view/App.tsx': buildAppSource(id, title, mode),
    'manifest.ts': buildManifestSource(id, title, mode),
  };

  for (const [relPath, content] of Object.entries(files)) {
    await fs.writeFile(path.join(targetDir, relPath), content, 'utf-8');
  }

  console.log(`\n[create-component] 생성 완료: packages/components/${id} (mode=${mode})`);
  console.log('다음 단계:');
  console.log(`  1. packages/components/${id}/manifest.ts 와 view/App.tsx 수정`);
  console.log('  2. npm run build');
  console.log(`  3. npm run add:component -- ${id}`);
  console.log('  4. MCP 호스트에서 ' + id.replace(/-/g, '_') + ' 도구 사용');
}

main().catch((err) => {
  console.error('[create-component] Failed:', err);
  process.exit(1);
});
