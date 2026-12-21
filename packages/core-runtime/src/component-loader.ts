import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { componentKit } from './component-kit.js';
import type { AnyComponentDefinition } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_COMPONENTS_DIR = path.resolve(__dirname, '..', '..', 'components');
/** 예전 위치(서버 코드 폴더 안)의 설정 파일. 처음 한 번 사용자 폴더로 옮긴다. */
export const LEGACY_CONFIG_PATH = path.resolve(__dirname, '..', '..', '..', 'mcp-app-components.json');
export const DEFAULT_USER_HOME = path.join(os.homedir(), '.mcp-app-components');

/**
 * 컴포넌트를 찾는 위치의 출처.
 * - path: MCP_APP_COMPONENTS_PATH에 적은 폴더 (프로젝트 · 팀 공유 폴더 등)
 * - user: 사용자 개인 폴더 (기본 ~/.mcp-app-components/components)
 * - builtin: 이 저장소의 packages/components
 */
export type ComponentSource = 'path' | 'user' | 'builtin';

export interface ComponentDir {
  dir: string;
  source: ComponentSource;
}

const COMPONENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

function expandHome(p: string): string {
  return p === '~' || p.startsWith(`~${path.sep}`) || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p;
}

/** 사용자 데이터 폴더 (MCP_APP_COMPONENTS_HOME, 기본 ~/.mcp-app-components) */
export function resolveUserHome(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(expandHome(env.MCP_APP_COMPONENTS_HOME?.trim() || DEFAULT_USER_HOME));
}

/**
 * 켜 둔 컴포넌트 목록을 저장하는 설정 파일.
 * 서버 코드를 지우거나 업데이트해도 남도록 사용자 폴더에 둔다 (MCP_APP_COMPONENTS_CONFIG로 바꿀 수 있음).
 */
export function resolveConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.MCP_APP_COMPONENTS_CONFIG?.trim();
  return custom ? path.resolve(expandHome(custom)) : path.join(resolveUserHome(env), 'config.json');
}

/**
 * 서버 시작 시 사용자 폴더를 준비한다.
 * - components 폴더를 미리 만들어, 대화 중 처음 만든 컴포넌트도 재시작 없이 감시되게 한다.
 * - 설정 파일이 아직 없고 예전 위치에 있으면 복사해 온다 (켜 둔 목록이 사라지지 않게).
 */
export async function prepareUserHome(
  env: NodeJS.ProcessEnv = process.env,
  legacyConfigPath: string = LEGACY_CONFIG_PATH,
): Promise<{ migratedFrom?: string }> {
  await fsp.mkdir(path.join(resolveUserHome(env), 'components'), { recursive: true });
  if (env.MCP_APP_COMPONENTS_CONFIG?.trim()) return {};
  const configPath = resolveConfigPath(env);
  try {
    await fsp.access(configPath);
    return {};
  } catch {
    // 아직 없음
  }
  try {
    await fsp.copyFile(legacyConfigPath, configPath, fs.constants.COPYFILE_EXCL);
    return { migratedFrom: legacyConfigPath };
  } catch {
    return {};
  }
}

/**
 * 컴포넌트를 찾을 폴더를 우선순위 순서로 돌려준다. 같은 id가 여러 곳에 있으면 앞쪽이 이긴다.
 * 1) MCP_APP_COMPONENTS_PATH (path.delimiter로 여러 개) → 2) 사용자 폴더 → 3) 내장 폴더
 */
export function resolveComponentDirs(env: NodeJS.ProcessEnv = process.env): ComponentDir[] {
  const dirs: ComponentDir[] = [];
  const seen = new Set<string>();
  const add = (raw: string, source: ComponentSource) => {
    const dir = path.resolve(expandHome(raw));
    if (seen.has(dir)) return;
    seen.add(dir);
    dirs.push({ dir, source });
  };

  for (const entry of (env.MCP_APP_COMPONENTS_PATH ?? '').split(path.delimiter)) {
    if (entry.trim()) add(entry.trim(), 'path');
  }
  add(path.join(resolveUserHome(env), 'components'), 'user');
  add(DEFAULT_COMPONENTS_DIR, 'builtin');
  return dirs;
}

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
 * 고정돼 있으면 설정 파일을 바꿔도 resolveEnabledComponents가 무시하므로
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
 * 우선순위: CLI(--all / --with) → 환경변수(MCP_APP_COMPONENTS) → 설정 파일(~/.mcp-app-components/config.json) → []
 */
export async function resolveEnabledComponents(options?: {
  argv?: string[];
  env?: NodeJS.ProcessEnv;
  configPath?: string;
}): Promise<EnabledComponentSelection> {
  const argv = options?.argv ?? process.argv.slice(2);
  const env = options?.env ?? process.env;
  const configPath = options?.configPath ?? resolveConfigPath(env);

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
  /** 컴포넌트 폴더 경로 */
  dir: string;
  source: ComponentSource;
}

/**
 * 폴더 안에서 manifest 파일을 찾는다.
 * 내장 컴포넌트는 기존대로 빌드 결과(dist-server/manifest.js)만 쓴다.
 * 저장소 밖 컴포넌트는 빌드 없이 쓸 수 있도록 manifest.mjs · manifest.js · manifest.ts도 받는다.
 */
const BUILTIN_MANIFEST_CANDIDATES = [path.join('dist-server', 'manifest.js')];
const EXTERNAL_MANIFEST_CANDIDATES = [
  path.join('dist-server', 'manifest.js'),
  'manifest.mjs',
  'manifest.js',
  'manifest.ts',
];

async function findManifestFile(
  componentDir: string,
  source: ComponentSource,
): Promise<{ manifestPath: string; mtimeMs: number } | null> {
  const candidates = source === 'builtin' ? BUILTIN_MANIFEST_CANDIDATES : EXTERNAL_MANIFEST_CANDIDATES;
  for (const rel of candidates) {
    const manifestPath = path.join(componentDir, rel);
    try {
      const stat = await fsp.stat(manifestPath);
      if (stat.isFile()) return { manifestPath, mtimeMs: stat.mtimeMs };
    } catch {
      // 다음 후보
    }
  }
  return null;
}

/**
 * packages/components/* 하위의 빌드된 dist-server/manifest.js 를 동적으로 스캔한다.
 */
export async function discoverComponentManifests(
  componentsDir: string = DEFAULT_COMPONENTS_DIR,
  source: ComponentSource = 'builtin',
): Promise<DiscoveredManifest[]> {
  let entries: fs.Dirent[];
  try {
    entries = await fsp.readdir(componentsDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const found: DiscoveredManifest[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !COMPONENT_ID_PATTERN.test(entry.name)) continue;
    const dir = path.join(componentsDir, entry.name);
    // manifest가 없는 폴더(예: universal-view, 빌드 전 내장 컴포넌트)는 건너뜀
    const manifest = await findManifestFile(dir, source);
    if (manifest) {
      found.push({ folder: entry.name, dir, source, ...manifest });
    }
  }

  found.sort((a, b) => a.folder.localeCompare(b.folder));
  return found;
}

/**
 * 여러 위치에서 manifest를 모은다. 같은 id는 우선순위가 높은 위치의 것만 남기고 나머지는 shadowed로 돌려준다.
 */
export async function discoverAllComponentManifests(
  dirs: ComponentDir[] = resolveComponentDirs(),
): Promise<{ manifests: DiscoveredManifest[]; shadowed: DiscoveredManifest[] }> {
  const byId = new Map<string, DiscoveredManifest>();
  const shadowed: DiscoveredManifest[] = [];
  for (const { dir, source } of dirs) {
    for (const item of await discoverComponentManifests(dir, source)) {
      if (byId.has(item.folder)) shadowed.push(item);
      else byId.set(item.folder, item);
    }
  }
  const manifests = Array.from(byId.values()).sort((a, b) => a.folder.localeCompare(b.folder));
  return { manifests, shadowed };
}

/**
 * manifest 모듈을 불러와 컴포넌트 정의로 만든다.
 * - .ts는 tsx로 바로 불러온다 (빌드 불필요).
 * - default export가 함수면 componentKit을 넘겨 호출한다 (외부 폴더에 node_modules가 없어도 됨).
 */
// 파일 경로별로 마지막으로 불러온 수정 시각과 정의를 기억한다.
// tsImport는 호출마다 모듈을 새로 만들고 이전 모듈은 해제되지 않으므로,
// 내용이 그대로인 파일을 Settings · 핫 리로드 때마다 다시 불러오면 메모리가 계속 늘어난다.
const manifestCache = new Map<string, { mtimeMs: number; definition: AnyComponentDefinition | null }>();

export function invalidateManifestCache(manifestPath: string): void {
  manifestCache.delete(manifestPath);
}

export async function importComponentManifest(
  item: Pick<DiscoveredManifest, 'manifestPath' | 'mtimeMs'>,
  options?: { cacheBust?: boolean },
): Promise<AnyComponentDefinition | null> {
  const cached = manifestCache.get(item.manifestPath);
  if (cached && cached.mtimeMs === item.mtimeMs) {
    return cached.definition;
  }
  const definition = await importManifestUncached(item, options);
  manifestCache.set(item.manifestPath, { mtimeMs: item.mtimeMs, definition });
  return definition;
}

async function importManifestUncached(
  item: Pick<DiscoveredManifest, 'manifestPath' | 'mtimeMs'>,
  options?: { cacheBust?: boolean },
): Promise<AnyComponentDefinition | null> {
  const fileUrl = pathToFileURL(item.manifestPath).href;
  let mod: { default?: unknown };
  if (item.manifestPath.endsWith('.ts')) {
    // tsImport는 호출마다 별도 네임스페이스로 불러오므로 캐시 무효화용 쿼리가 필요 없다
    const { tsImport } = (await import('tsx/esm/api')) as {
      tsImport: (specifier: string, parentURL: string) => Promise<{ default?: unknown }>;
    };
    mod = await tsImport(fileUrl, import.meta.url);
  } else {
    const specifier = options?.cacheBust ? `${fileUrl}?v=${Math.floor(item.mtimeMs)}` : fileUrl;
    mod = (await import(specifier)) as { default?: unknown };
  }

  // tsx로 불러온 CJS 형태 모듈은 default가 한 겹 더 감싸져 있을 수 있다
  let exported = mod.default;
  if (exported && typeof exported === 'object' && 'default' in exported && !('id' in exported)) {
    exported = (exported as { default?: unknown }).default;
  }
  const definition =
    typeof exported === 'function' ? await (exported as (kit: typeof componentKit) => unknown)(componentKit) : exported;
  if (definition && typeof definition === 'object' && typeof (definition as { id?: unknown }).id === 'string') {
    return definition as AnyComponentDefinition;
  }
  return null;
}

/**
 * 디스크의 빌드된 컴포넌트 매니페스트를 동적 import로 로드한다.
 * cacheBust=true 시 mtime 쿼리 파라미터를 붙여 Node ESM 모듈 캐시를 우회한다.
 */
export async function loadComponentsFromDisk(options?: {
  /** 지정하면 이 폴더 하나만 내장 폴더처럼 스캔한다 (테스트 · 하위 호환용) */
  componentsDir?: string;
  cacheBust?: boolean;
  enabledIds?: EnabledComponentSelection;
}): Promise<AnyComponentDefinition[]> {
  const enabledIds = options?.enabledIds ?? 'all';
  if (Array.isArray(enabledIds) && enabledIds.length === 0) {
    return [];
  }
  const enabledSet = Array.isArray(enabledIds) ? new Set(enabledIds) : null;

  const dirs: ComponentDir[] = options?.componentsDir
    ? [{ dir: options.componentsDir, source: 'builtin' }]
    : resolveComponentDirs();
  const { manifests, shadowed } = await discoverAllComponentManifests(dirs);
  for (const item of shadowed) {
    if (enabledSet && !enabledSet.has(item.folder)) continue;
    process.stderr.write(
      `[mcp-app-components] ${item.folder}: ${item.dir} 는 우선순위가 더 높은 같은 id의 컴포넌트에 가려져 로드하지 않습니다.\n`,
    );
  }

  const loaded: AnyComponentDefinition[] = [];
  for (const item of manifests) {
    if (enabledSet && !enabledSet.has(item.folder)) {
      continue;
    }
    try {
      const definition = await importComponentManifest(item, { cacheBust: options?.cacheBust });
      if (!definition) {
        process.stderr.write(`[mcp-app-components] ${item.manifestPath}: 컴포넌트 정의를 찾지 못해 건너뜁니다.\n`);
        continue;
      }
      if (item.source !== 'builtin' && definition.id !== item.folder) {
        process.stderr.write(
          `[mcp-app-components] ${item.manifestPath}: id(${definition.id})가 폴더 이름(${item.folder})과 달라 건너뜁니다.\n`,
        );
        continue;
      }
      loaded.push(definition);
    } catch (err) {
      if (item.source === 'builtin') throw err;
      // 저장소 밖 컴포넌트 하나가 깨져도 서버와 다른 컴포넌트는 계속 동작해야 한다
      process.stderr.write(
        `[mcp-app-components] ${item.manifestPath}: 로드 실패로 건너뜁니다 (${err instanceof Error ? err.message : String(err)}).\n`,
      );
    }
  }

  return loaded;
}

/**
 * 컴포넌트를 찾는 모든 위치와 설정 파일 변경을 감시한다.
 */
export function watchComponentsDirectory(
  onChange: () => void,
  options?: {
    componentsDir?: string;
    configPath?: string;
    debounceMs?: number;
  },
): () => void {
  const dirs = options?.componentsDir ? [options.componentsDir] : resolveComponentDirs().map((d) => d.dir);
  const configPath = options?.configPath ?? resolveConfigPath();
  const configDir = path.dirname(configPath);
  const configName = path.basename(configPath);
  const debounceMs = options?.debounceMs ?? 400;
  let timer: NodeJS.Timeout | null = null;
  const watchers: fs.FSWatcher[] = [];
  let configWatcher: fs.FSWatcher | null = null;

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, debounceMs);
    timer.unref();
  };

  for (const dir of dirs) {
    // 아직 없는 위치는 감시하지 않는다. 사용자 폴더는 prepareUserHome이 시작 시 만들어 두므로 항상 감시된다.
    try {
      const watcher = fs.watch(dir, { recursive: true }, (_eventType, filename) => {
        if (!filename) {
          schedule();
          return;
        }
        const normalized = filename.replace(/\\/g, '/');
        if (
          normalized.endsWith('dist-server/manifest.js') ||
          normalized.endsWith('dist/index.html') ||
          /(^|\/)manifest\.(ts|js|mjs)$/.test(normalized) ||
          !normalized.includes('/')
        ) {
          schedule();
        }
      });
      watcher.on('error', () => {
        // 감시 오류로 MCP 서버가 죽지 않도록 무시
      });
      watchers.push(watcher);
    } catch {
      // 폴더가 없거나 감시 미지원 환경이면 조용히 건너뜀
    }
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
    for (const watcher of watchers) {
      try {
        watcher.close();
      } catch {
        // ignore
      }
    }
    try {
      configWatcher?.close();
    } catch {
      // ignore
    }
  };
}
