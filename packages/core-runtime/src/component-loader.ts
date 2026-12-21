import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { AnyComponentDefinition } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_COMPONENTS_DIR = path.resolve(__dirname, '..', '..', 'components');
export const DEFAULT_CONFIG_PATH = path.resolve(__dirname, '..', '..', '..', 'mcp-app-components.json');

export type EnabledComponentSelection = 'all' | string[];

export interface ComponentConfigFile {
  enabled?: string[];
}

function parseIdList(raw: string): EnabledComponentSelection {
  const items = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (items.includes('*') || items.includes('all')) {
    return 'all';
  }
  return Array.from(new Set(items));
}

/**
 * 실행 인자(--all / --with)나 환경 변수(MCP_APP_COMPONENTS)가 활성 목록을 고정하고 있는지 판별한다.
 * 고정돼 있으면 mcp-app-components.json을 바꿔도 resolveEnabledComponents가 무시하므로
 * Settings UI의 켜기/끄기가 핫 리로드 때 되돌아간다.
 */
export function detectEnabledOverride(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): 'cli' | 'env' | null {
  if (argv.some((arg) => arg === '--all' || arg === '--with' || arg.startsWith('--with='))) {
    return 'cli';
  }
  if (typeof env.MCP_APP_COMPONENTS === 'string' && env.MCP_APP_COMPONENTS.trim().length > 0) {
    return 'env';
  }
  return null;
}

/**
 * 활성화할 컴포넌트 목록을 결정한다 (Opt-in 기본값: []).
 * 우선순위: CLI(--all / --with) → 환경변수(MCP_APP_COMPONENTS) → mcp-app-components.json → []
 */
export async function resolveEnabledComponents(options?: {
  argv?: string[];
  env?: NodeJS.ProcessEnv;
  configPath?: string;
}): Promise<EnabledComponentSelection> {
  const argv = options?.argv ?? process.argv.slice(2);
  const env = options?.env ?? process.env;
  const configPath = options?.configPath ?? env.MCP_APP_COMPONENTS_CONFIG ?? DEFAULT_CONFIG_PATH;

  if (argv.includes('--all')) {
    return 'all';
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg) continue;
    const nextArg = argv[i + 1];
    if (arg === '--with' && nextArg) {
      return parseIdList(nextArg);
    }
    if (arg.startsWith('--with=')) {
      return parseIdList(arg.slice('--with='.length));
    }
  }

  if (typeof env.MCP_APP_COMPONENTS === 'string' && env.MCP_APP_COMPONENTS.trim().length > 0) {
    return parseIdList(env.MCP_APP_COMPONENTS);
  }

  try {
    const raw = await fsp.readFile(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as ComponentConfigFile;
    if (Array.isArray(parsed.enabled)) {
      if (parsed.enabled.includes('*') || parsed.enabled.includes('all')) {
        return 'all';
      }
      return Array.from(
        new Set(
          parsed.enabled
            .filter((item): item is string => typeof item === 'string')
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      );
    }
  } catch {
    // 설정 파일이 없거나 읽을 수 없으면 기본 Opt-in(빈 목록) 유지
  }

  return [];
}

export interface DiscoveredManifest {
  folder: string;
  manifestPath: string;
  mtimeMs: number;
}

/**
 * packages/components/* 하위의 빌드된 dist-server/manifest.js 를 동적으로 스캔한다.
 */
export async function discoverComponentManifests(
  componentsDir: string = DEFAULT_COMPONENTS_DIR,
): Promise<DiscoveredManifest[]> {
  let entries: fs.Dirent[];
  try {
    entries = await fsp.readdir(componentsDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const found: DiscoveredManifest[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const manifestPath = path.join(componentsDir, entry.name, 'dist-server', 'manifest.js');
    try {
      const stat = await fsp.stat(manifestPath);
      if (stat.isFile()) {
        found.push({ folder: entry.name, manifestPath, mtimeMs: stat.mtimeMs });
      }
    } catch {
      // dist-server/manifest.js 가 없는 폴더(예: universal-view)는 건너뜀
    }
  }

  found.sort((a, b) => a.folder.localeCompare(b.folder));
  return found;
}

/**
 * 디스크의 빌드된 컴포넌트 매니페스트를 동적 import로 로드한다.
 * cacheBust=true 시 mtime 쿼리 파라미터를 붙여 Node ESM 모듈 캐시를 우회한다.
 */
export async function loadComponentsFromDisk(options?: {
  componentsDir?: string;
  cacheBust?: boolean;
  enabledIds?: EnabledComponentSelection;
}): Promise<AnyComponentDefinition[]> {
  const enabledIds = options?.enabledIds ?? 'all';
  if (Array.isArray(enabledIds) && enabledIds.length === 0) {
    return [];
  }
  const enabledSet = Array.isArray(enabledIds) ? new Set(enabledIds) : null;

  const manifests = await discoverComponentManifests(options?.componentsDir);
  const loaded: AnyComponentDefinition[] = [];

  for (const item of manifests) {
    if (enabledSet && !enabledSet.has(item.folder)) {
      continue;
    }
    const fileUrl = pathToFileURL(item.manifestPath).href;
    const specifier = options?.cacheBust ? `${fileUrl}?v=${Math.floor(item.mtimeMs)}` : fileUrl;
    const mod = (await import(specifier)) as { default?: AnyComponentDefinition };
    if (mod.default && typeof mod.default.id === 'string') {
      loaded.push(mod.default);
    }
  }

  return loaded;
}

/**
 * packages/components 디렉터리와 mcp-app-components.json 설정 파일 변경을 감시한다.
 */
export function watchComponentsDirectory(
  onChange: () => void,
  options?: {
    componentsDir?: string;
    configPath?: string;
    debounceMs?: number;
  },
): () => void {
  const dir = options?.componentsDir ?? DEFAULT_COMPONENTS_DIR;
  const configPath = options?.configPath ?? process.env.MCP_APP_COMPONENTS_CONFIG ?? DEFAULT_CONFIG_PATH;
  const configDir = path.dirname(configPath);
  const configName = path.basename(configPath);
  const debounceMs = options?.debounceMs ?? 400;
  let timer: NodeJS.Timeout | null = null;
  let watcher: fs.FSWatcher | null = null;
  let configWatcher: fs.FSWatcher | null = null;

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, debounceMs);
    timer.unref();
  };

  try {
    watcher = fs.watch(dir, { recursive: true }, (_eventType, filename) => {
      if (!filename) {
        schedule();
        return;
      }
      const normalized = filename.replace(/\\/g, '/');
      if (
        normalized.endsWith('dist-server/manifest.js') ||
        normalized.endsWith('dist/index.html') ||
        !normalized.includes('/')
      ) {
        schedule();
      }
    });
    watcher.on('error', () => {
      // 감시 오류로 MCP 서버가 죽지 않도록 무시
    });
  } catch {
    // 감시 미지원 환경이면 조용히 비활성화
  }

  try {
    configWatcher = fs.watch(configDir, (_eventType, filename) => {
      if (!filename || filename === configName) {
        schedule();
      }
    });
    configWatcher.on('error', () => {
      // ignore
    });
  } catch {
    // ignore
  }

  return () => {
    if (timer) clearTimeout(timer);
    try {
      watcher?.close();
    } catch {
      // ignore
    }
    try {
      configWatcher?.close();
    } catch {
      // ignore
    }
  };
}
