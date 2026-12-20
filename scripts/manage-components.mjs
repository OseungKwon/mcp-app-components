#!/usr/bin/env node
/**
 * 내장 프리셋 및 커스텀 컴포넌트 활성화/비활성화 CLI (mcp-app-components.json 관리).
 * 사용법:
 *   npm run add:component -- curl-viewer pr-reviewer
 *   npm run add:component -- --all
 *   npm run remove:component -- curl-viewer
 *   npm run remove:component -- --all
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const componentsDir = path.join(rootDir, 'packages', 'components');
const configPath = process.env.MCP_APP_COMPONENTS_CONFIG || path.join(rootDir, 'mcp-app-components.json');

async function listAvailableIds() {
  const entries = await fs.readdir(componentsDir, { withFileTypes: true });
  const ids = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      await fs.access(path.join(componentsDir, entry.name, 'manifest.ts'));
      ids.push(entry.name);
    } catch {
      // universal-view 등 manifest.ts 없는 폴더 제외
    }
  }
  ids.sort((a, b) => a.localeCompare(b));
  return ids;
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
  await fs.writeFile(configPath, JSON.stringify({ enabled: uniqueSorted }, null, 2) + '\n', 'utf-8');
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
    console.log('[mcp-app-components] 모든 선택 컴포넌트를 비활성화했습니다. (render_ui만 유지)');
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
