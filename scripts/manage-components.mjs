#!/usr/bin/env node
/**
 * 내장 프리셋 및 커스텀 컴포넌트 활성화/비활성화 CLI (~/.mcp-app-components/config.json 관리).
 * 사용법:
 *   npm run add:component -- command-reviewer
 *   npm run add:component -- --all
 *   npm run remove:component -- command-reviewer
 *   npm run remove:component -- --all
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const coreEntry = path.join(rootDir, 'packages', 'core-runtime', 'dist', 'index.js');

/** core-runtime 빌드 결과를 불러와 서버와 같은 설정 파일 위치(~/.mcp-app-components/config.json)를 쓴다. */
async function loadCore() {
  try {
    return await import(pathToFileURL(coreEntry).href);
  } catch {
    throw new Error('core-runtime 빌드 결과가 없습니다. npm run build:core 를 먼저 실행하세요.');
  }
}
const core = await loadCore();
await core.prepareUserHome();
const configPath = core.resolveConfigPath();

/** 내장 폴더뿐 아니라 MCP_APP_COMPONENTS_PATH · 사용자 폴더의 컴포넌트까지 core 카탈로그 기준으로 찾는다. */
async function listAvailableIds() {
  const catalog = await core.inspectComponentCatalog({ configPath });
  return catalog.items.map((item) => item.id).sort((a, b) => a.localeCompare(b));
}

async function readEnabled() {
  try {
    const raw = await fs.readFile(configPath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.enabled)) {
      return parsed.enabled.filter((v) => typeof v === 'string');
    }
  } catch {
    // 파일 없음 → 빈 목록
  }
  return [];
}

async function writeEnabled(enabled) {
  const uniqueSorted = Array.from(new Set(enabled)).sort((a, b) => a.localeCompare(b));
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  let rest = {};
  try {
    const parsed = JSON.parse(await fs.readFile(configPath, 'utf-8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) rest = parsed;
  } catch {
    // 없거나 깨진 파일이면 새로 만든다
  }
  await fs.writeFile(configPath, JSON.stringify({ ...rest, enabled: uniqueSorted }, null, 2) + '\n', 'utf-8');
  return uniqueSorted;
}

async function main() {
  const [action, ...rest] = process.argv.slice(2);
  if (action !== 'add' && action !== 'remove') {
    console.error('사용법: node scripts/manage-components.mjs <add|remove> <component-id... | --all>');
    process.exit(1);
  }

  const available = await listAvailableIds();
  const availableSet = new Set(available);
  const current = await readEnabled();
  const useAll = rest.includes('--all');
  const targets = rest.filter((arg) => !arg.startsWith('--'));

  if (!useAll && targets.length === 0) {
    console.error(`대상 컴포넌트를 지정하세요. 사용 가능: ${available.join(', ')}`);
    process.exit(1);
  }

  if (action === 'add') {
    const toAdd = useAll ? available : targets;
    const unknown = toAdd.filter((id) => !availableSet.has(id));
    if (unknown.length > 0) {
      console.error(`알 수 없는 컴포넌트: ${unknown.join(', ')}\n사용 가능: ${available.join(', ')}`);
      process.exit(1);
    }
    const next = await writeEnabled([...current, ...toAdd]);
    console.log(`[mcp-app-components] 활성화 완료: ${toAdd.join(', ')}`);
    console.log(`[mcp-app-components] 현재 활성 목록 (${next.length}): ${next.join(', ') || '(없음)'}`);
    return;
  }

  if (useAll) {
    await writeEnabled([]);
    console.log('[mcp-app-components] 모든 선택 컴포넌트를 비활성화했습니다. (view만 유지)');
    return;
  }

  const removeSet = new Set(targets);
  const next = await writeEnabled(current.filter((id) => !removeSet.has(id)));
  console.log(`[mcp-app-components] 비활성화 완료: ${targets.join(', ')}`);
  console.log(`[mcp-app-components] 현재 활성 목록 (${next.length}): ${next.join(', ') || '(없음)'}`);
}

main().catch((err) => {
  console.error('[manage-components] Failed:', err);
  process.exit(1);
});
