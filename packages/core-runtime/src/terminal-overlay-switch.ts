import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { resolveActiveOverlaySocket } from './adapters/overlay-ipc-client.js';
import { resolveConfigPath, resolveUserHome } from './component-loader.js';
import type { UiBlock } from './protocol.js';
import type { AnyComponentDefinition, ComponentDefinition } from './types.js';

/**
 * 대화 안에서 터미널 덮는 화면(agent-ui-overlay 래퍼)을 켜고 끄는 내장 컴포넌트 (도구 이름: terminal_overlay).
 *
 * 래퍼는 터미널 앞에 끼워 넣는 방식이라 터미널 종류(Ghostty · iTerm · tmux …)도 AI CLI 종류도 가리지 않는다.
 * 켜기는 셸 설정 파일에 표시한 구역(BEGIN … END) 하나를 넣고, 끄기는 그 구역만 뺀다. 바꾸기 전에 백업한다.
 * 넣는 함수는 래퍼 파일 · node · python3 가 없거나, 이미 래퍼 안이거나, AGENT_UI_OVERLAY_SKIP 이 있으면 원래 명령을 그대로 실행한다.
 */
export const TERMINAL_OVERLAY_ID = 'terminal-overlay';
export const TERMINAL_OVERLAY_TOOL = 'terminal_overlay';

export const OVERLAY_BLOCK_BEGIN = '# >>> mcp-app-components terminal overlay >>>';
export const OVERLAY_BLOCK_END = '# <<< mcp-app-components terminal overlay <<<';

type Shell = 'zsh' | 'bash' | 'fish';
const ACTION_LABEL = { enable: '켜기', disable: '끄기' } as const;

const InputSchema = z.object({
  action: z.enum(['enable', 'disable']).describe('enable: 다음 실행부터 덮는 화면 켜기, disable: 끄기(넣은 구역만 지움)'),
  commands: z
    .array(z.string().regex(/^[a-z][a-z0-9._-]{0,40}$/, '명령 이름은 영문 소문자 · 숫자 · . _ - 만 씁니다'))
    .min(1)
    .max(5)
    .optional()
    .describe('래퍼로 감쌀 AI CLI 명령 이름. 지금 쓰고 있는 CLI를 넣는다 (예: ["claude"], ["gemini"], ["codex"]). 기본 ["claude"]'),
  sessionId: z.string().optional(),
});
type Input = z.infer<typeof InputSchema>;

interface Normalized {
  action: Input['action'];
  shell: Shell;
  rcFile: string;
  beforeSha256: string | null;
  nextText: string;
  commands: string[];
}

interface Summary {
  action: Input['action'];
  rcFile: string;
  commands: string[];
  backup?: string;
  message: string;
}

const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest('hex');
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const shortenHome = (p: string) => (p.startsWith(os.homedir()) ? `~${p.slice(os.homedir().length)}` : p);

export interface TerminalOverlayDeps {
  shell?: string;
  rcFile?: string;
  overlayCli?: string;
  nodePath?: string;
}

function defaultOverlayCli(): string {
  // dist/ 와 src/ 어디서 불러도 packages/tui-overlay/dist/cli.js 를 가리킨다
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..', 'tui-overlay', 'dist', 'cli.js');
}

/**
 * 지금 node의 안정된 경로. process.execPath는 버전이 붙은 실제 경로(…/Cellar/node/24.4.1/bin/node)라
 * 업그레이드하면 사라진다. PATH에서 같은 실행 파일을 가리키는 항목(/opt/homebrew/bin/node 등)이 있으면 그걸 쓴다.
 */
function stableNodePath(): string {
  const real = (p: string) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return null;
    }
  };
  const target = real(process.execPath);
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, 'node');
    if (candidate !== process.execPath && real(candidate) === target) return candidate;
  }
  return process.execPath;
}

function resolveTarget(deps: TerminalOverlayDeps): { shell: Shell; rcFile: string; overlayCli: string; nodePath: string } {
  const shellName = path.basename(deps.shell ?? process.env.SHELL ?? '');
  if (shellName !== 'zsh' && shellName !== 'bash' && shellName !== 'fish') {
    throw new Error(`지금 셸(${shellName || '알 수 없음'})은 아직 지원하지 않습니다. zsh · bash · fish 에서 켤 수 있습니다.`);
  }
  const home = os.homedir();
  const rcFile =
    deps.rcFile ??
    process.env.MCP_APP_COMPONENTS_SHELL_RC ??
    {
      zsh: path.join(process.env.ZDOTDIR ?? home, '.zshrc'),
      bash: path.join(home, '.bashrc'),
      fish: path.join(home, '.config', 'fish', 'conf.d', 'mcp-app-components.fish'),
    }[shellName];
  return {
    shell: shellName,
    rcFile,
    overlayCli: deps.overlayCli ?? process.env.MCP_APP_COMPONENTS_OVERLAY_CLI ?? defaultOverlayCli(),
    nodePath: deps.nodePath ?? stableNodePath(),
  };
}

export function renderOverlayBlock(shell: Shell, commands: string[], nodePath: string, overlayCli: string): string {
  const fns = commands.map((cmd) =>
    shell === 'fish'
      ? [
          `function ${cmd} --wraps ${cmd}`,
          `  if test -z "$AGENT_UI_OVERLAY_SOCK"; and test -z "$AGENT_UI_OVERLAY_SKIP"; and test -f ${q(overlayCli)}; and test -x ${q(nodePath)}; and command -q python3`,
          `    ${q(nodePath)} ${q(overlayCli)} -- ${cmd} $argv`,
          '  else',
          `    command ${cmd} $argv`,
          '  end',
          'end',
        ].join('\n')
      : [
          `${cmd}() {`,
          `  if [ -z "\${AGENT_UI_OVERLAY_SOCK:-}" ] && [ -z "\${AGENT_UI_OVERLAY_SKIP:-}" ] && [ -f ${q(overlayCli)} ] && [ -x ${q(nodePath)} ] && command -v python3 >/dev/null 2>&1; then`,
          `    ${q(nodePath)} ${q(overlayCli)} -- ${cmd} "$@"`,
          '  else',
          `    command ${cmd} "$@"`,
          '  fi',
          '}',
        ].join('\n'),
  );
  return [
    OVERLAY_BLOCK_BEGIN,
    '# mcp-app-components가 넣은 구역입니다. 대화에서 "터미널 화면 꺼 줘"라고 하면 이 구역만 지웁니다.',
    '# 한 번만 건너뛰려면: AGENT_UI_OVERLAY_SKIP=1 <명령>',
    ...fns,
    OVERLAY_BLOCK_END,
  ].join('\n');
}

/** 표시한 구역을 뺀 본문과, 구역이 있었는지를 돌려준다. 표시가 짝이 맞지 않으면 건드리지 않는다. */
export function stripOverlayBlock(text: string): { text: string; block: string | null } {
  const begin = text.indexOf(OVERLAY_BLOCK_BEGIN);
  const end = text.indexOf(OVERLAY_BLOCK_END);
  if (begin < 0 && end < 0) return { text, block: null };
  if (begin < 0 || end < begin || text.indexOf(OVERLAY_BLOCK_BEGIN, begin + 1) >= 0) {
    throw new Error('셸 설정 파일의 mcp-app-components 구역 표시가 짝이 맞지 않아 건드리지 않았습니다. 파일을 확인해야 합니다.');
  }
  const stop = end + OVERLAY_BLOCK_END.length;
  const block = text.slice(begin, stop);
  let before = text.slice(0, begin);
  let after = text.slice(stop);
  if (after.startsWith('\n')) after = after.slice(1);
  if (before.endsWith('\n\n')) before = before.slice(0, -1); // 켤 때 넣은 빈 줄
  return { text: before + after, block };
}

function hasPython3(): boolean {
  const r = spawnSync('python3', ['--version'], { stdio: 'ignore' });
  return r.status === 0;
}

export function createTerminalOverlaySwitch(deps: TerminalOverlayDeps = {}): AnyComponentDefinition {
  const definition: ComponentDefinition<Input, Normalized, Summary, Summary> = {
    id: TERMINAL_OVERLAY_ID,
    toolName: TERMINAL_OVERLAY_TOOL,
    title: 'Terminal Overlay',
    description: [
      '사용자가 터미널에서 카드를 터미널 덮는 화면으로 보고 싶다고 하거나("터미널 화면 켜 줘"), 그 화면을 끄고 싶다고 할 때 쓴다.',
      '사용자에게 래퍼 명령이나 셸 설정 편집을 안내하지 말고 이 도구를 쓴다.',
      '켜면 셸 설정 파일(~/.zshrc 등)에 표시한 구역을 넣어, 다음에 그 CLI를 새로 실행할 때부터 덮는 화면이 뜬다. 지금 열린 세션에는 적용되지 않는다.',
      'commands에는 지금 쓰고 있는 AI CLI 명령 이름을 넣는다. 사용자가 승인해야 반영되고, 바꾸기 전에 백업한다.',
    ].join(' '),
    inputSchema: InputSchema,

    prepare: async (input) => {
      const target = resolveTarget(deps);
      const commands = [...new Set(input.commands ?? ['claude'])];
      let current = '';
      let exists = false;
      try {
        current = await fsp.readFile(target.rcFile, 'utf-8');
        exists = true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
      const stripped = stripOverlayBlock(current);

      let nextText: string;
      let block: string | null = null;
      if (input.action === 'enable') {
        if (!fs.existsSync(target.overlayCli)) {
          throw new Error(`터미널 화면 프로그램(${target.overlayCli})을 찾지 못했습니다. mcp-app-components 설치가 완전하지 않습니다.`);
        }
        if (!hasPython3()) throw new Error('터미널 화면에는 python3 가 필요한데 찾지 못했습니다.');
        block = renderOverlayBlock(target.shell, commands, target.nodePath, target.overlayCli);
        if (stripped.block === block) throw new Error(`터미널 화면은 이미 켜져 있습니다 (${shortenHome(target.rcFile)}).`);
        const base = stripped.text;
        nextText = `${base}${base === '' || base.endsWith('\n') ? '' : '\n'}${base === '' ? '' : '\n'}${block}\n`;
      } else {
        if (!stripped.block) throw new Error(`터미널 화면은 이미 꺼져 있습니다 (${shortenHome(target.rcFile)}에 구역이 없습니다).`);
        nextText = stripped.text;
      }

      const rc = shortenHome(target.rcFile);
      const cmdList = commands.join(', ');
      const changed = input.action === 'enable' ? block! : stripped.block!;
      const sideEffects =
        input.action === 'enable'
          ? [
              `${rc} ${exists ? '끝에' : '새로 만들고'} 표시한 구역 추가 (${stripped.block ? '기존 구역은 바꿈' : `${cmdList} 함수`})`,
              exists ? `바꾸기 전 ${rc} 백업 (~/.mcp-app-components/.backups/shell)` : '백업할 기존 파일 없음',
              `다음에 ${cmdList} 를 새로 실행할 때부터 덮는 화면 적용 (지금 세션은 그대로)`,
            ]
          : [`${rc} 에서 표시한 구역만 삭제`, `바꾸기 전 ${rc} 백업 (~/.mcp-app-components/.backups/shell)`, '다음 실행부터 원래 명령으로 실행'];

      const details: UiBlock[] = [
        {
          type: 'kv',
          title: `터미널 화면 ${ACTION_LABEL[input.action]}`,
          items: [
            { key: '셸', value: target.shell },
            { key: '바꿀 파일', value: rc },
            { key: '감쌀 명령', value: cmdList },
            { key: '한 번만 건너뛰기', value: `AGENT_UI_OVERLAY_SKIP=1 ${commands[0]}` },
          ],
        },
        { type: 'code', title: input.action === 'enable' ? '넣을 구역' : '지울 구역', language: target.shell === 'fish' ? 'fish' : 'bash', content: changed },
      ];

      return {
        normalized: {
          action: input.action,
          shell: target.shell,
          rcFile: target.rcFile,
          beforeSha256: exists ? sha256(current) : null,
          nextText,
          commands,
        },
        requiresApproval: true,
        reviewCard: {
          commandPreview: `${ACTION_LABEL[input.action]} 터미널 화면 · ${rc} (${cmdList})`,
          sideEffects: { value: sideEffects, provenance: 'derived' },
          rollback: {
            value: input.action === 'enable' ? '대화에서 "터미널 화면 꺼 줘" (terminal_overlay disable)' : '대화에서 "터미널 화면 켜 줘" (terminal_overlay enable)',
            provenance: 'derived',
          },
          risk: {
            level: 'medium',
            reasons: ['셸을 열 때마다 읽는 설정 파일을 바꿉니다. 표시한 구역만 건드리고 백업합니다'],
          },
          details,
        },
      };
    },

    execute: async (n) => {
      let current: string | null = null;
      try {
        current = await fsp.readFile(n.rcFile, 'utf-8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
      if ((current === null ? null : sha256(current)) !== n.beforeSha256) {
        throw new Error('승인 화면을 띄운 뒤 셸 설정 파일이 바뀌어 반영하지 않았습니다. 다시 요청하세요.');
      }

      let backup: string | undefined;
      if (current !== null) {
        const dir = path.join(resolveUserHome(), '.backups', 'shell');
        await fsp.mkdir(dir, { recursive: true });
        backup = path.join(dir, `${path.basename(n.rcFile)}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
        await fsp.writeFile(backup, current, 'utf-8');
      }

      if (n.action === 'disable' && n.shell === 'fish' && n.nextText.trim() === '' && path.basename(n.rcFile) === 'mcp-app-components.fish') {
        await fsp.rm(n.rcFile, { force: true }); // 우리가 만든 전용 파일
      } else {
        await fsp.mkdir(path.dirname(n.rcFile), { recursive: true });
        // rename 대신 덮어쓰기: dotfiles 저장소로 이어진 심볼릭 링크를 끊지 않는다
        await fsp.writeFile(n.rcFile, n.nextText, 'utf-8');
      }

      const cmd = n.commands[0];
      const summary: Summary = {
        action: n.action,
        rcFile: n.rcFile,
        commands: n.commands,
        ...(backup ? { backup } : {}),
        message:
          n.action === 'enable'
            ? `켰습니다. 지금 세션을 닫고 새 터미널에서 ${cmd} 를 실행하면(또는 이어서 열면) 카드가 터미널 덮는 화면으로 뜹니다. 한 번만 건너뛰려면 AGENT_UI_OVERLAY_SKIP=1 ${cmd}.`
            : `껐습니다. 새 터미널에서 ${cmd} 를 실행할 때부터 원래대로 실행됩니다.`,
      };
      return { summary, uiPayload: summary };
    },

    toUiDocument: (ctx) => {
      const p = ctx.uiPayload;
      if (!p) return null;
      const items = [
        { key: '바꾼 파일', value: shortenHome(p.rcFile) },
        { key: '감싼 명령', value: p.commands.join(', ') },
      ];
      if (p.backup) items.push({ key: '백업', value: shortenHome(p.backup) });
      return {
        title: `터미널 화면 ${ACTION_LABEL[p.action]} 완료`,
        status: 'ok',
        blocks: [
          { type: 'callout', tone: 'ok', title: `터미널 화면 ${ACTION_LABEL[p.action]} 완료`, body: p.message },
          { type: 'kv', items },
        ],
      };
    },
  };
  return definition as unknown as AnyComponentDefinition;
}

/** MCP 클라이언트 이름(clientInfo.name) → 감쌀 CLI 명령. 모르는 클라이언트에는 묻지 않는다. */
const CLIENT_COMMANDS: Record<string, string> = {
  'claude-code': 'claude',
  claude: 'claude',
  'gemini-cli': 'gemini',
  gemini: 'gemini',
  'gemini-cli-mcp-client': 'gemini',
  codex: 'codex',
  'codex-mcp-client': 'codex',
  'qwen-code': 'qwen',
  opencode: 'opencode',
};

export function commandForClient(name: string | undefined): string | null {
  if (!name) return null;
  return CLIENT_COMMANDS[name.toLowerCase()] ?? null;
}

type OfferState = 'accepted' | 'declined';

async function readOfferState(): Promise<OfferState | undefined> {
  try {
    const cfg = JSON.parse(await fsp.readFile(resolveConfigPath(), 'utf-8')) as { terminalOverlay?: { offer?: OfferState } };
    return cfg.terminalOverlay?.offer;
  } catch {
    return undefined;
  }
}

async function writeOfferState(offer: OfferState): Promise<void> {
  const file = resolveConfigPath();
  let cfg: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(await fsp.readFile(file, 'utf-8')) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) cfg = parsed as Record<string, unknown>;
  } catch {
    // 없으면 새로 만든다
  }
  cfg.terminalOverlay = { offer, at: new Date().toISOString() };
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, JSON.stringify(cfg, null, 2) + '\n', 'utf-8');
}

let offeredInThisProcess = false;

/** 테스트용: 한 프로세스에 한 번만 묻는 기록을 지운다 */
export function resetTerminalOverlayOffer(): void {
  offeredInThisProcess = false;
}

/**
 * 터미널 호스트에서 카드를 보여 줄 때, 덮는 화면이 꺼져 있으면 그 자리에서 승인 창(Elicitation)으로 켤지 묻는다.
 * 사용자가 따로 "터미널 화면 켜 줘"를 알 필요가 없게 한다. 승인 창은 MCP 규격이라 어느 터미널 CLI에서도 같다.
 * 묻는 건 서버 프로세스당 한 번, 거절하면 config.json에 남겨 다시 묻지 않는다. 결과를 모델에게 알릴 한 줄을 돌려준다.
 */
export async function maybeOfferTerminalOverlay(
  server: McpServer,
  host: { supportsUi: boolean; supportsElicitation: boolean },
  deps: TerminalOverlayDeps = {},
): Promise<string | null> {
  if (offeredInThisProcess || host.supportsUi || !host.supportsElicitation) return null;
  if (process.env.MCP_APP_COMPONENTS_OVERLAY_OFFER === '0') return null;
  if (resolveActiveOverlaySocket() !== null) return null; // 이미 덮는 화면 안
  const cmd = commandForClient(server.server.getClientVersion()?.name);
  if (!cmd) return null;
  if (await readOfferState()) return null;

  const definition = createTerminalOverlaySwitch(deps) as unknown as ComponentDefinition<Input, Normalized, Summary, Summary>;
  const ctx = { sessionId: 'terminal-overlay-offer', hostSupportsUi: false, hostSupportsElicitation: true } as never;
  let prepared: Awaited<ReturnType<NonNullable<typeof definition.prepare>>>;
  try {
    prepared = await definition.prepare!({ action: 'enable', commands: [cmd] }, ctx);
  } catch {
    return null; // 이미 켜져 있음 · 지원하지 않는 셸 · python3 없음 → 조용히 넘어간다
  }
  offeredInThisProcess = true;

  const rc = shortenHome(prepared.normalized.rcFile);
  const block = (prepared.reviewCard?.details ?? []).find((b) => b.type === 'code') as { content?: string } | undefined;
  const message = [
    '카드를 터미널 전체 화면으로 보시겠어요? Accept: 켜기 · Decline: 다시 묻지 않기',
    `적용: 다음에 ${cmd} 를 새로 열 때부터 (지금 세션은 그대로) · 끄기: 대화에서 "터미널 화면 꺼 줘"`,
    `바뀌는 것: ${rc} 끝에 표시한 구역 추가 (바꾸기 전 백업)`,
    '',
    block?.content ?? '',
  ].join('\n');

  try {
    const answer = await server.server.elicitInput(
      { mode: 'form', message, requestedSchema: { type: 'object', properties: {} } },
      { timeout: 10 * 60_000 },
    );
    if (answer.action === 'accept') {
      await definition.execute!(prepared.normalized, ctx);
      await writeOfferState('accepted');
      return `터미널 전체 화면 보기: 이 서버가 카드를 처음 보여 주며 띄운 승인 창에서 사용자가 켬 · 바뀐 파일 ${rc} (표시한 구역, 백업 있음) · 다음에 ${cmd} 를 새로 열 때부터 적용 · 끄기 terminal_overlay disable`;
    }
    if (answer.action === 'decline') {
      await writeOfferState('declined');
      return '터미널 전체 화면 보기: 이 서버가 카드를 처음 보여 주며 띄운 승인 창에서 사용자가 거절함 · 파일은 바뀌지 않음 · 다시 묻지 않음 (원하면 terminal_overlay enable)';
    }
    return null; // 취소(Esc): 기록하지 않고 이번 실행에서는 다시 묻지 않는다
  } catch {
    return null;
  }
}
