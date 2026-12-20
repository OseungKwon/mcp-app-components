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
  'aws-cli-reviewer',
  'curl-viewer',
  'pr-reviewer',
  'sql-result-viewer',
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
  'aws-cli-reviewer': {
    samplePrompt: 'EC2 보안 그룹 변경 전에 AWS CLI 리뷰어로 diff랑 롤백 명령 확인해줘',
    document: {
      title: 'AWS CLI Reviewer · ec2 authorize-security-group-ingress',
      subtitle: 'ap-northeast-2 · sg-0a1b2c3d4e',
      status: 'warn',
      tags: [
        { label: 'HIGH RISK', tone: 'red' },
        { label: 'APPROVAL REQUIRED', tone: 'amber' },
      ],
      blocks: [
        {
          type: 'kv',
          title: '실행 검토 요약',
          items: [
            { key: '명령', value: 'aws ec2 authorize-security-group-ingress --group-id sg-0a1b2c3d4e --port 443' },
            { key: '예상 비용', value: '$0 / month (verified)', tone: 'ok' },
            { key: '롤백 명령', value: 'aws ec2 revoke-security-group-ingress --group-id sg-0a1b2c3d4e --port 443' },
          ],
        },
        {
          type: 'diff',
          title: 'Security Group Diff',
          lines: [
            '@@ inbound rules @@',
            '  tcp:80  10.0.0.0/16 (existing)',
            '+ tcp:443 10.0.0.0/16 (added)',
          ],
        },
      ],
    },
  },
  'curl-viewer': {
    samplePrompt: 'POST https://api.example.com/v1/orders cURL 요청을 검사하고 실행해줘',
    document: {
      title: 'cURL Viewer · POST /v1/orders',
      subtitle: 'https://api.example.com · 201 Created · 142ms',
      status: 'ok',
      tags: [
        { label: 'POST', tone: 'amber' },
        { label: 'MASKED AUTH', tone: 'blue' },
      ],
      blocks: [
        {
          type: 'kv',
          title: '요청 헤더 (시크릿 마스킹)',
          items: [
            { key: 'Authorization', value: 'Bearer ****9f2a', masked: true },
            { key: 'Content-Type', value: 'application/json' },
            { key: 'Network Guard', value: 'Public HTTPS allowed', tone: 'ok' },
          ],
        },
        {
          type: 'code',
          title: 'Response Body (JSON)',
          language: 'json',
          content: JSON.stringify({ orderId: 'ord_9481', status: 'created', amount: 42000 }, null, 2),
        },
      ],
    },
  },
  'pr-reviewer': {
    samplePrompt: '방금 조회한 PR #42 변경사항을 PR 리뷰어로 띄워줘',
    document: {
      title: '#42 Add opt-in preset loader and hot-reload',
      subtitle: 'by @oseungkwon · main ← feat/opt-in-presets',
      status: 'warn',
      tags: [
        { label: 'HIGH 1', tone: 'red' },
        { label: 'LOW 2', tone: 'green' },
      ],
      blocks: [
        {
          type: 'table',
          title: '변경 파일별 위험도',
          columns: ['파일', '위험도', '변경량', '사유'],
          rows: [
            ['packages/core-runtime/src/component-loader.ts', 'HIGH', '+106 / -1', '런타임 로더 및 설정 감시 변경'],
            ['scripts/manage-components.mjs', 'LOW', '+98 / -0', '신규 CLI 스크립트 추가'],
          ],
        },
        {
          type: 'diff',
          title: 'Diff · component-loader.ts',
          lines: [
            '@@ -50,4 +50,8 @@',
            '- export async function loadComponentsFromDisk() {',
            '+ export async function loadComponentsFromDisk(options) {',
            '+   const enabledIds = options?.enabledIds ?? "all";',
          ],
        },
      ],
    },
  },
  'sql-result-viewer': {
    samplePrompt: '조회한 주문 쿼리 결과를 SQL 뷰어로 보여줘',
    document: {
      title: 'SQL Result Viewer · recent_orders',
      subtitle: 'postgres-prod · 3 rows · 18ms',
      status: 'ok',
      blocks: [
        {
          type: 'code',
          title: 'SQL',
          language: 'sql',
          content: 'SELECT id, customer, status, total_krw FROM orders ORDER BY created_at DESC LIMIT 3;',
        },
        {
          type: 'table',
          title: '조회 결과 (행 선택 가능)',
          columns: ['id', 'customer', 'status', 'total_krw'],
          rows: [
            ['ord_9481', 'kim@example.com', 'PAID', '42000'],
            ['ord_9480', 'lee@example.com', 'PENDING', '19500'],
            ['ord_9479', 'park@example.com', 'PAID', '88000'],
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

function buildFallbackPreview(id: string, title: string, description: string, mode: 'presenter' | 'executor'): UiDocument {
  return {
    title,
    subtitle: `open_${id.replace(/-/g, '_')} · ${mode}`,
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
          { key: '도구명', value: `open_${id.replace(/-/g, '_')}` },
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
    const previewDocument = sample?.document ?? buildFallbackPreview(id, title, description, mode);
    const samplePrompt = sample?.samplePrompt ?? `${title}(open_${id.replace(/-/g, '_')})로 샘플 데이터를 보여줘`;
    const enabled = enabledSelection === 'all' || Boolean(enabledSet?.has(id) || enabledSet?.has(folder));

    items.push({
      id,
      toolName: `open_${id.replace(/-/g, '_')}`,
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
