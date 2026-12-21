import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { BUILTIN_PRESET_IDS, mutateComponentCatalog } from './component-catalog.js';
import {
  detectEnabledOverride,
  discoverAllComponentManifests,
  resolveComponentDirs,
  resolveEnabledComponents,
  resolveUserHome,
  type ComponentSource,
} from './component-loader.js';
import type { UiBlock } from './protocol.js';
import type { AnyComponentDefinition, ComponentDefinition, RiskSummary } from './types.js';

/**
 * 대화 안에서 컴포넌트를 켜고 끄고 지우는 내장 컴포넌트 (도구 이름: change_component).
 *
 * Settings 화면의 manage_component_catalog는 GUI에서만 부를 수 있어, 터미널 호스트에서는
 * "그 카드 지워 줘"를 처리할 방법이 없었다. 같은 일을 승인 게이트(planHash · 1회 실행 · Elicitation · 승인 바)를 거쳐 하게 한다.
 * 지울 때는 먼저 ~/.mcp-app-components/.backups 에 폴더째 복사해 되살릴 수 있게 한다.
 */
export const COMPONENT_SWITCH_ID = 'component-switch';
export const COMPONENT_SWITCH_TOOL = 'change_component';

const SOURCE_LABEL: Record<ComponentSource, string> = {
  user: '내 컴포넌트 (~/.mcp-app-components)',
  path: '공유 폴더 (MCP_APP_COMPONENTS_PATH)',
  builtin: '내장 컴포넌트',
};

const ACTION_LABEL = { enable: '켜기', disable: '끄기', delete: '지우기' } as const;

const SwitchInputSchema = z.object({
  id: z.string().min(1).max(80).describe('컴포넌트 id (kebab-case). 도구 이름이 아니라 id다: release_check → release-check'),
  action: z.enum(['enable', 'disable', 'delete']).describe('enable: 켜기, disable: 끄기(파일은 남김), delete: 지우기(백업 후 삭제)'),
  sessionId: z.string().optional(),
});

type SwitchInput = z.infer<typeof SwitchInputSchema>;

interface SwitchNormalized {
  id: string;
  action: SwitchInput['action'];
  dir: string;
  manifestPath: string;
  manifestSha256: string | null;
}

interface SwitchSummary {
  id: string;
  action: SwitchInput['action'];
  message: string;
  backupDir?: string;
}

const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest('hex');

async function hashFile(file: string): Promise<string | null> {
  try {
    return sha256(await fsp.readFile(file, 'utf-8'));
  } catch {
    return null;
  }
}

export interface ComponentSwitchDeps {
  /** 디스크에서 컴포넌트를 다시 불러와 서버 도구 목록에 반영한다 (tools/list_changed 전송 포함) */
  reload: () => Promise<void>;
}

export function createComponentSwitch(deps: ComponentSwitchDeps): AnyComponentDefinition {
  const definition: ComponentDefinition<SwitchInput, SwitchNormalized, SwitchSummary, SwitchSummary> = {
    id: COMPONENT_SWITCH_ID,
    toolName: COMPONENT_SWITCH_TOOL,
    title: 'Change Component',
    description: [
      '사용자가 대화에서 컴포넌트(카드)를 켜거나 끄거나 지워 달라고 할 때 쓴다. 사용자에게 설정 파일 편집이나 npm 명령을 안내하지 말고 이 도구를 쓴다.',
      'id는 도구 이름이 아니라 컴포넌트 id다 (release_check 도구 → release-check).',
      '사용자가 승인해야 반영된다. 지우기는 먼저 ~/.mcp-app-components/.backups 에 복사해 두므로, 되살릴 때는 백업의 manifest.ts 내용을 save_component로 다시 보내면 된다.',
      '내장 컴포넌트와 공유 폴더 컴포넌트는 지울 수 없고 끄기만 된다.',
    ].join(' '),
    inputSchema: SwitchInputSchema,

    prepare: async (input) => {
      const id = input.id.trim();
      const { manifests } = await discoverAllComponentManifests(resolveComponentDirs());
      const target = manifests.find((m) => m.folder === id);
      if (!target) {
        const known = manifests.map((m) => m.folder).sort();
        throw new Error(`${id} 컴포넌트를 찾지 못했습니다. 있는 컴포넌트: ${known.join(', ') || '(없음)'}`);
      }

      if (input.action !== 'delete') {
        const pinned = detectEnabledOverride();
        if (pinned) {
          throw new Error(
            `서버가 ${pinned === 'cli' ? '실행 인자(--with / --all)' : 'MCP_APP_COMPONENTS 환경 변수'}로 켜는 목록을 고정하고 있어 대화에서 켜고 끌 수 없습니다. MCP 설정에서 이 값을 지워야 합니다.`,
          );
        }
      }

      const selection = await resolveEnabledComponents();
      const enabled = selection === 'all' ? true : selection.includes(id);
      if (input.action === 'enable' && enabled) throw new Error(`${id}는 이미 켜져 있습니다.`);
      if (input.action === 'disable') {
        if (selection === 'all') {
          throw new Error('설정이 모든 컴포넌트 켜기("*")로 되어 있어 하나만 끌 수 없습니다. config.json의 enabled를 id 목록으로 바꿔야 합니다.');
        }
        if (!enabled) throw new Error(`${id}는 이미 꺼져 있습니다.`);
      }
      if (input.action === 'delete') {
        if (target.source === 'builtin' || (BUILTIN_PRESET_IDS.has(id) && target.source !== 'user')) {
          throw new Error(`${id}는 내장 컴포넌트라 지울 수 없습니다. 끄기(disable)를 쓰세요.`);
        }
        if (target.source === 'path') {
          throw new Error(`${id}는 공유 폴더(${target.dir})의 컴포넌트라 대화에서 지우지 않습니다. 끄기(disable)를 쓰세요.`);
        }
      }

      const toolName = id.replace(/-/g, '_');
      const backupRoot = path.join(resolveUserHome(), '.backups', id);
      const sideEffects: string[] = {
        enable: [`${id} 켜기 (~/.mcp-app-components/config.json)`, `도구 ${toolName} 추가 (tools/list_changed)`],
        disable: [`${id} 끄기 (~/.mcp-app-components/config.json)`, `도구 ${toolName} 제거 (tools/list_changed)`, '파일은 그대로 남음'],
        delete: [`${target.dir} 를 ${backupRoot}/ 에 복사`, `${target.dir} 삭제`, `${id} 끄기 · 도구 ${toolName} 제거`],
      }[input.action];
      const rollback = {
        enable: `change_component로 ${id} 끄기`,
        disable: `change_component로 ${id} 켜기`,
        delete: `${backupRoot}/ 의 manifest.ts 내용을 save_component로 다시 저장`,
      }[input.action];

      const risk: RiskSummary = {
        level: input.action === 'delete' ? 'high' : input.action === 'enable' && target.source !== 'builtin' ? 'medium' : 'low',
        reasons: [
          {
            enable: target.source === 'builtin' ? '내장 컴포넌트를 켭니다' : '켜면 이 컴포넌트 코드가 서버 권한으로 실행됩니다',
            disable: '도구 목록에서 빠집니다. 파일은 남습니다',
            delete: '컴포넌트 폴더를 지웁니다. 백업에서 되살릴 수 있습니다',
          }[input.action],
        ],
      };

      const details: UiBlock[] = [
        {
          type: 'kv',
          title: `컴포넌트 ${ACTION_LABEL[input.action]}`,
          items: [
            { key: 'id', value: id },
            { key: '도구 이름', value: toolName },
            { key: '위치', value: SOURCE_LABEL[target.source] },
            { key: '폴더', value: target.dir },
            { key: '지금 상태', value: enabled ? '켜짐' : '꺼짐' },
          ],
        },
      ];

      return {
        normalized: {
          id,
          action: input.action,
          dir: target.dir,
          manifestPath: target.manifestPath,
          manifestSha256: await hashFile(target.manifestPath),
        },
        requiresApproval: true,
        reviewCard: {
          commandPreview: `${ACTION_LABEL[input.action]} ${id} (도구 ${toolName})`,
          sideEffects: { value: sideEffects, provenance: 'derived' },
          rollback: { value: rollback, provenance: 'derived' },
          risk,
          details,
        },
      };
    },

    execute: async (normalized) => {
      let backupDir: string | undefined;
      if (normalized.action === 'delete') {
        if ((await hashFile(normalized.manifestPath)) !== normalized.manifestSha256) {
          throw new Error('승인 화면을 띄운 뒤 컴포넌트 파일이 바뀌어 지우지 않았습니다. 다시 요청하세요.');
        }
        backupDir = path.join(resolveUserHome(), '.backups', normalized.id, new Date().toISOString().replace(/[:.]/g, '-'));
        await fsp.mkdir(path.dirname(backupDir), { recursive: true });
        await fsp.cp(normalized.dir, backupDir, {
          recursive: true,
          filter: (src) => path.basename(src) !== 'node_modules',
        });
      }

      const mutated = await mutateComponentCatalog({ action: normalized.action, componentId: normalized.id });
      await deps.reload();

      const summary: SwitchSummary = {
        id: normalized.id,
        action: normalized.action,
        message: mutated.message,
        ...(backupDir ? { backupDir } : {}),
      };
      return { summary, uiPayload: summary };
    },

    toUiDocument: (ctx) => {
      const p = ctx.uiPayload;
      if (!p) return null;
      const blocks: UiBlock[] = [{ type: 'callout', tone: 'ok', title: `${p.id} ${ACTION_LABEL[p.action]} 완료`, body: p.message }];
      if (p.backupDir) {
        blocks.push({
          type: 'kv',
          items: [
            { key: '백업', value: p.backupDir },
            { key: '되살리기', value: '백업의 manifest.ts 내용을 save_component로 다시 저장' },
          ],
        });
      }
      return { title: `${p.id} ${ACTION_LABEL[p.action]} 완료`, status: 'ok', blocks };
    },
  };
  return definition as unknown as AnyComponentDefinition;
}
