#!/usr/bin/env node
/**
 * run-workspaces.mjs — 외부 의존성 없는 경량 병렬 워크스페이스 실행기.
 *
 * npm run <script> --workspaces 의 직렬 실행 및 프로세스 기동 오버헤드를 줄이기 위해
 * 각 워크스페이스의 스크립트를 CPU 코어 수에 맞춰 병렬로 직접 실행한다.
 *
 * 사용법:
 *   node scripts/run-workspaces.mjs --script build:ui
 *   node scripts/run-workspaces.mjs --script typecheck --exclude @agent-ui/core-runtime,@agent-ui/tui-overlay
 *   node scripts/run-workspaces.mjs --verify
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function discoverWorkspaces() {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const patterns = Array.isArray(rootPkg.workspaces) ? rootPkg.workspaces : [];
  const workspaces = [];

  for (const pattern of patterns) {
    if (pattern.endsWith('/*')) {
      const baseDir = path.join(rootDir, pattern.slice(0, -2));
      if (!fs.existsSync(baseDir)) continue;
      for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const pkgPath = path.join(baseDir, entry.name, 'package.json');
        if (fs.existsSync(pkgPath)) {
          workspaces.push({
            dir: path.join(baseDir, entry.name),
            pkg: JSON.parse(fs.readFileSync(pkgPath, 'utf8')),
          });
        }
      }
    } else {
      const dir = path.join(rootDir, pattern);
      const pkgPath = path.join(dir, 'package.json');
      if (fs.existsSync(pkgPath)) {
        workspaces.push({
          dir,
          pkg: JSON.parse(fs.readFileSync(pkgPath, 'utf8')),
        });
      }
    }
  }

  return workspaces;
}

function buildPathEnv(workspaceDir) {
  const sep = process.platform === 'win32' ? ';' : ':';
  const bins = [
    path.join(workspaceDir, 'node_modules', '.bin'),
    path.join(rootDir, 'node_modules', '.bin'),
  ];
  return `${bins.join(sep)}${sep}${process.env.PATH ?? ''}`;
}

function runTask(task) {
  return new Promise((resolve) => {
    const start = performance.now();
    const child = spawn(task.command, {
      cwd: task.cwd,
      shell: true,
      env: {
        ...process.env,
        PATH: buildPathEnv(task.cwd),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('close', (code) => {
      const durationMs = Math.round(performance.now() - start);
      resolve({
        label: task.label,
        code: code ?? 1,
        durationMs,
        stdout,
        stderr,
      });
    });
  });
}

async function runParallel(tasks, concurrency = Math.max(2, os.cpus().length)) {
  if (tasks.length === 0) return;

  const results = new Array(tasks.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < tasks.length) {
      const idx = nextIndex++;
      const res = await runTask(tasks[idx]);
      results[idx] = res;
      const status = res.code === 0 ? '✓' : '✗';
      console.log(`${status} ${res.label} (${res.durationMs}ms)`);
      if (res.code !== 0) {
        if (res.stdout.trim()) process.stderr.write(`${res.stdout.trimEnd()}\n`);
        if (res.stderr.trim()) process.stderr.write(`${res.stderr.trimEnd()}\n`);
      }
    }
  }

  const workerCount = Math.min(concurrency, tasks.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const failed = results.filter((r) => r.code !== 0);
  if (failed.length > 0) {
    console.error(`\nFailed tasks (${failed.length}): ${failed.map((f) => f.label).join(', ')}`);
    process.exit(1);
  }
}

function tasksForScript(workspaces, scriptName, excludeSet = new Set()) {
  const tasks = [];
  for (const ws of workspaces) {
    if (excludeSet.has(ws.pkg.name)) continue;
    const command = ws.pkg.scripts?.[scriptName];
    if (!command) continue;
    tasks.push({
      label: `${ws.pkg.name}:${scriptName}`,
      cwd: ws.dir,
      command,
    });
  }
  return tasks;
}

function parseArgs(argv) {
  const opts = {
    script: null,
    exclude: new Set(),
    verify: false,
    buildAll: false,
    concurrency: Math.max(2, os.cpus().length),
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--script' && argv[i + 1]) {
      opts.script = argv[++i];
    } else if (arg === '--exclude' && argv[i + 1]) {
      for (const name of argv[++i].split(',').map((s) => s.trim()).filter(Boolean)) {
        opts.exclude.add(name);
      }
    } else if (arg === '--concurrency' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isInteger(n) && n > 0) opts.concurrency = n;
    } else if (arg === '--verify') {
      opts.verify = true;
    } else if (arg === '--build') {
      opts.buildAll = true;
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const workspaces = discoverWorkspaces();
  const byName = new Map(workspaces.map((ws) => [ws.pkg.name, ws]));

  if (opts.buildAll || opts.verify) {
    const core = byName.get('@agent-ui/core-runtime');
    const tui = byName.get('@agent-ui/tui-overlay');

    // Stage 1: core-runtime (tsc 빌드 + 타입체크)
    if (core?.pkg.scripts?.build) {
      await runParallel(
        [{ label: `${core.pkg.name}:build`, cwd: core.dir, command: core.pkg.scripts.build }],
        1,
      );
    }

    // Stage 2: tui-overlay (tsc 빌드 + 타입체크) + 컴포넌트 서버 번들 (esbuild) 병렬
    const stage2 = [];
    if (tui?.pkg.scripts?.build) {
      stage2.push({ label: `${tui.pkg.name}:build`, cwd: tui.dir, command: tui.pkg.scripts.build });
    }
    stage2.push(...tasksForScript(workspaces, 'build:server'));

    if (opts.buildAll) {
      // build 모드: UI 빌드도 Stage 2에서 바로 병렬 실행
      stage2.push(...tasksForScript(workspaces, 'build:ui'));
      await runParallel(stage2, opts.concurrency);
      return;
    }

    await runParallel(stage2, opts.concurrency);

    // Stage 3 (verify): UI 빌드 + 나머지 워크스페이스 typecheck + 전체 테스트를 한 번에 병렬 실행
    // (core-runtime, tui-overlay는 Stage 1~2의 tsc -p tsconfig.json에서 이미 타입체크 완료)
    const alreadyTypechecked = new Set(['@agent-ui/core-runtime', '@agent-ui/tui-overlay']);
    const stage3 = [
      ...tasksForScript(workspaces, 'build:ui'),
      ...tasksForScript(workspaces, 'typecheck', alreadyTypechecked),
      ...tasksForScript(workspaces, 'test'),
    ];
    await runParallel(stage3, opts.concurrency);
    return;
  }

  if (!opts.script) {
    console.error('사용법: node scripts/run-workspaces.mjs (--script <name> | --build | --verify)');
    process.exit(1);
  }

  const tasks = tasksForScript(workspaces, opts.script, opts.exclude);
  await runParallel(tasks, opts.concurrency);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
