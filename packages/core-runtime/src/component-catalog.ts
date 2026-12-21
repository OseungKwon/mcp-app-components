import fsp from 'node:fs/promises';
import path from 'node:path';
import { renderUiDocumentCard } from './adapters/terminal-card.js';
import {
  type ComponentDir,
  type ComponentSource,
  resolveConfigPath,
  discoverAllComponentManifests,
  importComponentManifest,
  resolveComponentDirs,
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
  /** 컴포넌트를 찾은 위치의 출처 (path · user · builtin) */
  source: ComponentSource;
  /** 컴포넌트 폴더 경로 */
  location: string;
  /** custom: 전용 React UI, universal: 공용 universal-view로 렌더링 */
  uiMode: 'custom' | 'universal';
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

interface CatalogCandidate {
  folder: string;
  dir: string;
  source: ComponentSource;
  manifestPath: string | null;
  mtimeMs: number;
}

/**
 * 카탈로그에 올릴 컴포넌트 폴더를 모은다.
 * 로더와 같은 우선순위로 찾고, 내장 폴더의 빌드 전 컴포넌트(manifest.ts만 있음)도 목록에는 보여 준다.
 */
async function collectCatalogCandidates(dirs: ComponentDir[]): Promise<CatalogCandidate[]> {
  const { manifests } = await discoverAllComponentManifests(dirs);
  const byId = new Map<string, CatalogCandidate>(
    manifests.map((m) => [m.folder, { folder: m.folder, dir: m.dir, source: m.source, manifestPath: m.manifestPath, mtimeMs: m.mtimeMs }]),
  );
  for (const { dir, source } of dirs) {
    if (source !== 'builtin') continue;
    let entries: import('node:fs').Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || byId.has(entry.name)) continue;
      const folderDir = path.join(dir, entry.name);
      if (await fileExists(path.join(folderDir, 'manifest.ts'))) {
        byId.set(entry.name, { folder: entry.name, dir: folderDir, source, manifestPath: null, mtimeMs: 0 });
      }
    }
  }
  return Array.from(byId.values());
}

function catalogDirs(componentsDir?: string): ComponentDir[] {
  return componentsDir ? [{ dir: componentsDir, source: 'builtin' }] : resolveComponentDirs();
}

export async function inspectComponentCatalog(options?: {
  componentsDir?: string;
  configPath?: string;
}): Promise<ComponentCatalogSnapshot> {
  const enabledSelection = await resolveEnabledComponents({ configPath: options?.configPath });
  const enabledSet = Array.isArray(enabledSelection) ? new Set(enabledSelection) : null;

  const items: ComponentCatalogItem[] = [];

  for (const candidate of await collectCatalogCandidates(catalogDirs(options?.componentsDir))) {
    const { folder, dir, source } = candidate;
    const builtUiPath = path.join(dir, 'dist', 'index.html');
    const hasBuiltUi = await fileExists(builtUiPath);

    let id = folder;
    let toolName = folder.replace(/-/g, '_');
    let title = folder;
    let description = '';
    let mode: 'presenter' | 'executor' = 'presenter';
    let tuiSupport: 'toUiDocument' | 'custom-text' | 'basic' = 'basic';
    let uiMode: 'custom' | 'universal' = 'custom';
    let loaded = false;

    if (candidate.manifestPath) {
      try {
        const def = await importComponentManifest(
          { manifestPath: candidate.manifestPath, mtimeMs: candidate.mtimeMs },
          { cacheBust: true },
        );
        if (def) {
          loaded = true;
          id = def.id ?? folder;
          toolName = def.toolName ?? id.replace(/-/g, '_');
          title = def.title ?? folder;
          description = def.description ?? '';
          mode = def.prepare || def.execute ? 'executor' : 'presenter';
          uiMode = def.uiEntryPath ? 'custom' : 'universal';
          tuiSupport = def.toUiDocument
            ? 'toUiDocument'
            : def.formatTextSummary
              ? 'custom-text'
              : 'basic';
        }
      } catch {
        // 빌드 불일치 · 로드 실패 시 기본값 유지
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
      source,
      location: dir,
      uiMode,
      enabled,
      // 전용 UI를 쓰는 컴포넌트는 UI 번들까지, universal-view를 쓰는 컴포넌트는 manifest 로드만 되면 사용 가능
      built: loaded && (uiMode === 'universal' || hasBuiltUi),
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
  await fsp.mkdir(path.dirname(configPath), { recursive: true });
  // enabled 말고 다른 설정(terminalOverlay 등)은 그대로 둔다
  let rest: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(await fsp.readFile(configPath, 'utf-8')) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) rest = parsed as Record<string, unknown>;
  } catch {
    // 없거나 깨진 파일이면 새로 쓴다
  }
  await fsp.writeFile(configPath, JSON.stringify({ ...rest, enabled: uniqueSorted }, null, 2) + '\n', 'utf-8');
  return uniqueSorted;
}

export async function mutateComponentCatalog(params: {
  action: 'enable' | 'disable' | 'delete';
  componentId: string;
  componentsDir?: string;
  configPath?: string;
}): Promise<{ message: string; enabled: string[] }> {
  const configPath = params.configPath ?? resolveConfigPath();
  const id = params.componentId.trim();

  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new Error(`유효하지 않은 컴포넌트 ID입니다: ${id}`);
  }

  const current = await readEnabledList(configPath);
  const target = (await collectCatalogCandidates(catalogDirs(params.componentsDir))).find((c) => c.folder === id);

  if (params.action === 'enable') {
    if (!target) {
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
  if (!target) {
    throw new Error(`존재하지 않는 컴포넌트입니다: ${id}`);
  }
  if (target.source === 'builtin' || (BUILTIN_PRESET_IDS.has(id) && target.source !== 'user')) {
    throw new Error(`내장 프리셋(${id})은 삭제할 수 없습니다. 비활성화(disable)를 사용하세요.`);
  }
  if (target.source === 'path') {
    // MCP_APP_COMPONENTS_PATH는 프로젝트 · 팀 공유 폴더일 수 있으므로 Settings에서 지우지 않는다
    throw new Error(`${id}는 공유 폴더(${target.dir})의 컴포넌트라 Settings에서 삭제할 수 없습니다. 비활성화를 사용하거나 폴더에서 직접 지우세요.`);
  }
  const parentDir = path.resolve(path.dirname(target.dir));
  const targetDir = path.resolve(target.dir);
  if (!targetDir.startsWith(parentDir + path.sep) || path.basename(targetDir) !== id) {
    throw new Error('허용되지 않은 컴포넌트 경로입니다.');
  }
  await fsp.rm(targetDir, { recursive: true, force: true });
  const next = await writeEnabledList(
    configPath,
    current.filter((item) => item !== id),
  );
  return { message: `커스텀 컴포넌트(${id})를 삭제했습니다.`, enabled: next };
}
