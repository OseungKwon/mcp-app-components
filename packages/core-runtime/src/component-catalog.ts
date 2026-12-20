import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderUiDocumentCard } from './adapters/terminal-card.js';
import {
  DEFAULT_COMPONENTS_DIR,
  DEFAULT_CONFIG_PATH,
  resolveEnabledComponents,
} from './component-loader.js';
import type { UiDocument } from './protocol.js';
import type { AnyComponentDefinition } from './types.js';

export const BUILTIN_PRESET_IDS = new Set([
  'command-reviewer',
]);

export interface ComponentCatalogItem {
  id: string;
  toolName: string;
  title: string;
  description: string;
  mode: 'presenter' | 'executor';
  builtin: boolean;
  enabled: boolean;
  built: boolean;
  tuiSupport: 'toUiDocument' | 'custom-text' | 'basic';
  samplePrompt: string;
  previewDocument: UiDocument;
  previewTerminalCard: string;
}

export interface ComponentCatalogSnapshot {
  enabledCount: number;
  totalCount: number;
  declarativeBlocks: string[];
  items: ComponentCatalogItem[];
}

const PRESET_SAMPLES: Record<string, { samplePrompt: string; document: UiDocument }> = {
  'command-reviewer': {
    samplePrompt: '프로덕션 API 재시작 명령 실행 전에 Command Reviewer로 위험도랑 롤백 명령 확인해줘',
    document: {
      title: 'Command Reviewer · 프로덕션 API 롤링 재시작',
      subtitle: 'kubernetes · /workspace/api',
      status: 'warn',
      tags: [
        { label: 'KUBERNETES', tone: 'gray' },
        { label: 'HIGH', tone: 'red' },
        { label: 'APPROVAL REQUIRED', tone: 'amber' },
      ],
      blocks: [
        {
          type: 'code',
          title: '실행 예정 명령어',
          language: 'bash',
          content: 'kubectl rollout restart deployment/api -n production',
        },
        {
          type: 'kv',
          title: '실행 검토 요약',
          items: [
            { key: '위험도', value: 'HIGH · 클러스터 워크로드 재시작', tone: 'warn' },
            { key: '영향 대상', value: 'production/deployment/api' },
            { key: '롤백 명령', value: 'kubectl rollout undo deployment/api -n production' },
          ],
        },
        {
          type: 'diff',
          title: '예상 변경 Diff',
          lines: [
            '@@ deployment/api (production) @@',
            '- LOG_LEVEL=debug',
            '+ LOG_LEVEL=info',
          ],
        },
      ],
    },
  },
};

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    const stat = await fsp.stat(targetPath);
    return stat.isFile();
  } catch {
    return false;
  }
}

function buildFallbackPreview(
  id: string,
  toolName: string,
  title: string,
  description: string,
  mode: 'presenter' | 'executor',
): UiDocument {
  return {
    title,
    subtitle: `${toolName} · ${mode}`,
    status: 'info',
    blocks: [
      {
        type: 'callout',
        tone: 'info',
        title: '커스텀 컴포넌트 프리뷰',
        body: description || `${title} 컴포넌트입니다.`,
      },
      {
        type: 'kv',
        title: '메타데이터',
        items: [
          { key: 'ID', value: id },
          { key: '도구명', value: toolName },
          { key: '실행 모드', value: mode },
        ],
      },
    ],
  };
}

export async function inspectComponentCatalog(options?: {
  componentsDir?: string;
  configPath?: string;
}): Promise<ComponentCatalogSnapshot> {
  const componentsDir = options?.componentsDir ?? DEFAULT_COMPONENTS_DIR;
  const enabledSelection = await resolveEnabledComponents({ configPath: options?.configPath });
  const enabledSet = Array.isArray(enabledSelection) ? new Set(enabledSelection) : null;

  let entries: import('node:fs').Dirent[];
  try {
    entries = await fsp.readdir(componentsDir, { withFileTypes: true });
  } catch {
    entries = [];
  }

  const items: ComponentCatalogItem[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const folder = entry.name;
    const dir = path.join(componentsDir, folder);
    const hasManifestTs = await fileExists(path.join(dir, 'manifest.ts'));
    if (!hasManifestTs) continue;

    const builtManifestPath = path.join(dir, 'dist-server', 'manifest.js');
    const builtUiPath = path.join(dir, 'dist', 'index.html');
    const hasBuiltServer = await fileExists(builtManifestPath);
    const hasBuiltUi = await fileExists(builtUiPath);

    let id = folder;
    let toolName = folder.replace(/-/g, '_');
    let title = folder;
    let description = '';
    let mode: 'presenter' | 'executor' = 'presenter';
    let tuiSupport: 'toUiDocument' | 'custom-text' | 'basic' = 'basic';

    if (hasBuiltServer) {
      try {
        const stat = await fsp.stat(builtManifestPath);
        const mod = (await import(`${pathToFileURL(builtManifestPath).href}?v=${Math.floor(stat.mtimeMs)}`)) as {
          default?: AnyComponentDefinition;
        };
        const def = mod.default;
        if (def && typeof def === 'object') {
          id = def.id ?? folder;
          toolName = def.toolName ?? id.replace(/-/g, '_');
          title = def.title ?? folder;
          description = def.description ?? '';
          mode = def.prepare || def.execute ? 'executor' : 'presenter';
          tuiSupport = def.toUiDocument
            ? 'toUiDocument'
            : def.formatTextSummary
              ? 'custom-text'
              : 'basic';
        }
      } catch {
        // 빌드 불일치 시 기본값 유지
      }
    }

    const sample = PRESET_SAMPLES[id];
    const previewDocument = sample?.document ?? buildFallbackPreview(id, toolName, title, description, mode);
    const samplePrompt = sample?.samplePrompt ?? `${title}(${toolName})로 샘플 데이터를 보여줘`;
    const enabled = enabledSelection === 'all' || Boolean(enabledSet?.has(id) || enabledSet?.has(folder));

    items.push({
      id,
      toolName,
      title,
      description,
      mode,
      builtin: BUILTIN_PRESET_IDS.has(id),
      enabled,
      built: hasBuiltServer && hasBuiltUi,
      tuiSupport,
      samplePrompt,
      previewDocument,
      previewTerminalCard: renderUiDocumentCard(previewDocument, `preview_${id}`),
    });
  }

  items.sort((a, b) => a.id.localeCompare(b.id));

  return {
    enabledCount: items.filter((item) => item.enabled).length,
    totalCount: items.length,
    declarativeBlocks: ['chart', 'kv', 'table', 'code', 'diff', 'callout', 'actions', 'form'],
    items,
  };
}

async function readEnabledList(configPath: string): Promise<string[]> {
  try {
    const raw = await fsp.readFile(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as { enabled?: unknown };
    if (Array.isArray(parsed.enabled)) {
      return parsed.enabled.filter((v): v is string => typeof v === 'string');
    }
  } catch {
    // ignore
  }
  return [];
}

async function writeEnabledList(configPath: string, enabled: string[]): Promise<string[]> {
  const uniqueSorted = Array.from(new Set(enabled)).sort((a, b) => a.localeCompare(b));
  await fsp.writeFile(configPath, JSON.stringify({ enabled: uniqueSorted }, null, 2) + '\n', 'utf-8');
  return uniqueSorted;
}

export async function mutateComponentCatalog(params: {
  action: 'enable' | 'disable' | 'delete';
  componentId: string;
  componentsDir?: string;
  configPath?: string;
}): Promise<{ message: string; enabled: string[] }> {
  const componentsDir = params.componentsDir ?? DEFAULT_COMPONENTS_DIR;
  const configPath = params.configPath ?? process.env.MCP_APP_COMPONENTS_CONFIG ?? DEFAULT_CONFIG_PATH;
  const id = params.componentId.trim();

  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new Error(`유효하지 않은 컴포넌트 ID입니다: ${id}`);
  }

  const targetDir = path.resolve(componentsDir, id);
  if (!targetDir.startsWith(path.resolve(componentsDir) + path.sep)) {
    throw new Error('허용되지 않은 컴포넌트 경로입니다.');
  }

  const current = await readEnabledList(configPath);

  if (params.action === 'enable') {
    const hasManifest = await fileExists(path.join(targetDir, 'manifest.ts'));
    if (!hasManifest) {
      throw new Error(`존재하지 않는 컴포넌트입니다: ${id}`);
    }
    const next = await writeEnabledList(configPath, [...current, id]);
    return { message: `${id} 컴포넌트를 활성화했습니다.`, enabled: next };
  }

  if (params.action === 'disable') {
    const next = await writeEnabledList(
      configPath,
      current.filter((item) => item !== id),
    );
    return { message: `${id} 컴포넌트를 비활성화했습니다.`, enabled: next };
  }

  // delete
  if (BUILTIN_PRESET_IDS.has(id)) {
    throw new Error(`내장 프리셋(${id})은 삭제할 수 없습니다. 비활성화(disable)를 사용하세요.`);
  }
  await fsp.rm(targetDir, { recursive: true, force: true });
  const next = await writeEnabledList(
    configPath,
    current.filter((item) => item !== id),
  );
  return { message: `커스텀 컴포넌트(${id})를 삭제했습니다.`, enabled: next };
}
