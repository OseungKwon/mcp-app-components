import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { AnyComponentDefinition } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_COMPONENTS_DIR = path.resolve(__dirname, '..', '..', 'components');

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
}): Promise<AnyComponentDefinition[]> {
  const manifests = await discoverComponentManifests(options?.componentsDir);
  const loaded: AnyComponentDefinition[] = [];

  for (const item of manifests) {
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
 * packages/components 디렉터리의 빌드 산출물(dist-server/manifest.js, dist/index.html) 변경을 감시한다.
 */
export function watchComponentsDirectory(
  onChange: () => void,
  options?: {
    componentsDir?: string;
    debounceMs?: number;
  },
): () => void {
  const dir = options?.componentsDir ?? DEFAULT_COMPONENTS_DIR;
  const debounceMs = options?.debounceMs ?? 400;
  let timer: NodeJS.Timeout | null = null;
  let watcher: fs.FSWatcher | null = null;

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

  return () => {
    if (timer) clearTimeout(timer);
    try {
      watcher?.close();
    } catch {
      // ignore
    }
  };
}
