#!/usr/bin/env node
/**
 * release.mjs — 버전 올림 · 검증 · 커밋 · 태그 · 푸시를 한 번에 처리하는 릴리스 헬퍼.
 *
 * 사용법:
 *   npm run release -- patch
 *   npm run release -- minor --push
 *   npm run release -- 0.2.0 --push
 *   npm run release -- patch --dry-run
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const MANIFEST_FILES = [
  'package.json',
  'server.json',
  '.claude-plugin/plugin.json',
  '.claude-plugin/marketplace.json',
  'gemini-extension.json',
];

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    cwd: rootDir,
    stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
  });
}

function nextVersion(current, bump) {
  if (/^\d+\.\d+\.\d+$/.test(bump)) return bump;
  const parts = current.split('.').map((n) => Number(n));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    throw new Error(`현재 버전을 해석할 수 없습니다: ${current}`);
  }
  const [major, minor, patch] = parts;
  if (bump === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  if (bump === 'major') return `${major + 1}.0.0`;
  throw new Error(`지원하지 않는 버전 인자입니다: ${bump} (patch | minor | major | x.y.z)`);
}

function updateManifest(relPath, version) {
  const fullPath = path.join(rootDir, relPath);
  const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  if (relPath === 'server.json') {
    data.version = version;
    if (Array.isArray(data.packages)) {
      for (const pkg of data.packages) {
        if (pkg && typeof pkg === 'object' && 'version' in pkg) {
          pkg.version = version;
        }
      }
    }
  } else if (relPath === '.claude-plugin/marketplace.json') {
    if (Array.isArray(data.plugins)) {
      for (const plugin of data.plugins) {
        if (plugin && typeof plugin === 'object' && 'version' in plugin) {
          plugin.version = version;
        }
      }
    }
  } else {
    data.version = version;
  }
  fs.writeFileSync(fullPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const shouldPush = args.includes('--push');
  const bump = args.find((a) => !a.startsWith('-'));

  if (!bump) {
    console.error('사용법: npm run release -- <patch|minor|major|x.y.z> [--push] [--dry-run]');
    process.exit(1);
  }

  if (!dryRun) {
    const status = run('git', ['status', '--porcelain'], { capture: true }).trim();
    if (status) {
      console.error('커밋되지 않은 변경 사항이 있습니다. 먼저 정리한 뒤 다시 실행하세요.\n' + status);
      process.exit(1);
    }
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const targetVersion = nextVersion(pkg.version, bump);
  const tag = `v${targetVersion}`;

  if (dryRun) {
    console.log(`[dry-run] ${pkg.version} -> ${targetVersion} (tag: ${tag})`);
    console.log(`[dry-run] 대상 파일: ${MANIFEST_FILES.join(', ')}`);
    if (shouldPush) console.log('[dry-run] git push origin main --follow-tags');
    return;
  }

  console.log(`버전 업데이트: ${pkg.version} -> ${targetVersion}`);
  for (const rel of MANIFEST_FILES) {
    updateManifest(rel, targetVersion);
  }

  console.log('빌드 · 타입 검사 · 테스트 실행 중...');
  run('npm', ['run', 'build']);
  run('npm', ['run', 'typecheck']);
  run('npm', ['test']);

  run('git', ['add', ...MANIFEST_FILES]);
  run('git', ['commit', '-m', `chore: ${targetVersion} 릴리스`]);
  run('git', ['tag', '-a', tag, '-m', `Release ${tag}`]);

  if (shouldPush) {
    run('git', ['push', 'origin', 'main', '--follow-tags']);
    console.log(`완료: ${tag} 태그를 origin에 푸시했습니다. GitHub Actions가 자동 배포를 시작합니다.`);
  } else {
    console.log(`로컬 커밋·태그(${tag}) 완료. 배포를 시작하려면 아래 명령을 실행하세요:`);
    console.log('  git push origin main --follow-tags');
  }
}

main();
