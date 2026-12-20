#!/usr/bin/env node
/**
 * 등록된 커스텀 컴포넌트와 선언형 render_ui 블록 목록을 조회하는 CLI.
 * 사용법:
 *   npm run list:components
 *   npm run list:components -- --json
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const componentsDir = path.join(rootDir, 'packages', 'components');
const configPath = process.env.MCP_APP_COMPONENTS_CONFIG || path.join(rootDir, 'mcp-app-components.json');

async function readEnabledSet() {
  try {
    const raw = await fs.readFile(configPath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.enabled)) {
      if (parsed.enabled.includes('*') || parsed.enabled.includes('all')) {
        return 'all';
      }
      return new Set(parsed.enabled.filter((v) => typeof v === 'string'));
    }
  } catch {
    // 설정 파일 없음 → 기본 비활성(Opt-in)
  }
  return new Set();
}

const DECLARATIVE_BLOCKS = [
  { type: 'chart', summary: '시계열/메트릭 라인 차트 (TUI Braille 지원)' },
  { type: 'kv', summary: 'Key-Value 요약 카드 (민감값 마스킹 지원)' },
  { type: 'table', summary: '열/행 표 데이터' },
  { type: 'code', summary: '코드·로그·JSON 스니펫' },
  { type: 'diff', summary: '변경점 Diff 뷰' },
  { type: 'callout', summary: '상태/경고/안내 배너' },
  { type: 'actions', summary: '사용자 선택/액션 버튼 묶음' },
  { type: 'form', summary: '입력 폼 (text, textarea, select, checkbox)' },
];

async function fileExists(targetPath) {
  try {
    const stat = await fs.stat(targetPath);
    return stat.isFile();
  } catch {
    return false;
  }
}

async function inspectComponents() {
  const entries = await fs.readdir(componentsDir, { withFileTypes: true });
  const enabledSet = await readEnabledSet();
  const results = [];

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
    let mode = 'presenter';
    let tuiSupport = 'basic';
    let hasEntrypoints = false;

    if (hasBuiltServer) {
      try {
        const mod = await import(pathToFileURL(builtManifestPath).href);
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
          hasEntrypoints = Array.isArray(def.entrypoints) && def.entrypoints.length > 0;
        }
      } catch {
        // 빌드 불일치 시 기본 정보만 유지
      }
    }

    results.push({
      id,
      toolName: `open_${id.replace(/-/g, '_')}`,
      title,
      mode,
      tuiSupport,
      enabled: enabledSet === 'all' || enabledSet.has(id) || enabledSet.has(folder),
      built: hasBuiltServer && hasBuiltUi,
      hasEntrypoints,
      description,
    });
  }

  results.sort((a, b) => a.id.localeCompare(b.id));
  return results;
}

function pad(str, len) {
  return str.length >= len ? str : str + ' '.repeat(len - str.length);
}

async function main() {
  const asJson = process.argv.includes('--json');
  const components = await inspectComponents();

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          declarativeTool: 'render_ui',
          blocks: DECLARATIVE_BLOCKS,
          components,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log('\n[1] Declarative UI Tool: render_ui (빌드 없이 즉시 사용)');
  for (const b of DECLARATIVE_BLOCKS) {
    console.log(`  - ${pad(b.type, 10)} ${b.summary}`);
  }

  console.log(`\n[2] Custom MCP App Components (${components.length}개)`);
  if (components.length === 0) {
    console.log('  (등록된 커스텀 컴포넌트 없음)');
    return;
  }

  const header = `  ${pad('ID', 20)} ${pad('STATE', 10)} ${pad('MODE', 11)} ${pad('TUI', 14)} ${pad('BUILD', 8)} TITLE`;
  console.log(header);
  console.log('  ' + '-'.repeat(header.length - 2));
  for (const c of components) {
    const state = c.enabled ? 'enabled' : 'available';
    const status = c.built ? 'ready' : 'pending';
    console.log(
      `  ${pad(c.id, 20)} ${pad(state, 10)} ${pad(c.mode, 11)} ${pad(c.tuiSupport, 14)} ${pad(status, 8)} ${c.title}`,
    );
  }
  console.log('\n  * 활성화: npm run add:component -- <id>  |  비활성화: npm run remove:component -- <id>\n');
}

main().catch((err) => {
  console.error('[list-components] Failed:', err);
  process.exit(1);
});
