import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';

export interface RunCommandOptions {
  cwd?: string;
  /** 이 시간이 지나면 프로세스 그룹 전체에 SIGTERM, killGraceMs 뒤에도 남아 있으면 SIGKILL (기본 30초) */
  timeoutMs?: number;
  killGraceMs?: number;
  /** stdout · stderr 각각 보관할 최대 글자 수. 넘치면 프로세스를 죽이지 않고 뒷부분만 버린다 (기본 16,000자) */
  maxOutputChars?: number;
  env?: NodeJS.ProcessEnv;
  shell?: string;
}

export interface RunCommandResult {
  /** 정상 종료 시 종료 코드, 시그널로 종료되면 null */
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  truncated: boolean;
  durationMs: number;
  /** 셸을 띄우지 못한 경우의 오류 메시지 */
  spawnError?: string;
}

function createCollector(maxChars: number) {
  const decoder = new StringDecoder('utf8');
  let text = '';
  let dropped = 0;
  const append = (str: string) => {
    const room = maxChars - text.length;
    if (room >= str.length) {
      text += str;
    } else {
      if (room > 0) text += str.slice(0, room);
      dropped += str.length - Math.max(room, 0);
    }
  };
  return {
    push(chunk: Buffer) {
      append(decoder.write(chunk));
    },
    result(): { text: string; truncated: boolean } {
      append(decoder.end());
      return dropped > 0
        ? { text: `${text}\n\n... (${dropped} chars truncated)`, truncated: true }
        : { text, truncated: false };
    },
  };
}

/**
 * 셸 명령을 실행하는 공통 헬퍼. executor 컴포넌트가 실행 · 시간 제한 · 출력 제한을 직접 구현하지 않도록 core에서 제공한다.
 * - POSIX에서는 새 프로세스 그룹으로 띄워, 시간 제한 시 파이프 · 백그라운드로 생긴 하위 프로세스까지 함께 종료한다.
 * - 출력이 제한을 넘어도 프로세스를 죽이지 않는다 (execFile의 maxBuffer처럼 실행 도중 끊기지 않음).
 * - 마스킹은 하지 않는다. 호출하는 컴포넌트가 vault.maskText 등으로 처리한다.
 */
export function runCommand(command: string, options: RunCommandOptions = {}): Promise<RunCommandResult> {
  const {
    cwd,
    timeoutMs = 30_000,
    killGraceMs = 2_000,
    maxOutputChars = 16_000,
    env = process.env,
    shell = '/bin/sh',
  } = options;
  const useProcessGroup = process.platform !== 'win32';
  const startedAt = Date.now();

  return new Promise((resolve) => {
    const stdout = createCollector(maxOutputChars);
    const stderr = createCollector(maxOutputChars);
    let timedOut = false;
    let settled = false;
    let graceTimer: NodeJS.Timeout | undefined;

    const child = spawn(shell, ['-c', command], {
      cwd,
      env,
      detached: useProcessGroup,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const killTree = (signal: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        if (useProcessGroup) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {
        // 이미 종료된 프로세스 그룹
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree('SIGTERM');
      graceTimer = setTimeout(() => killTree('SIGKILL'), killGraceMs);
    }, timeoutMs);

    const finish = (exitCode: number | null, signal: NodeJS.Signals | null, spawnError?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      if (timedOut) killTree('SIGKILL');
      const out = stdout.result();
      const err = stderr.result();
      resolve({
        exitCode,
        signal,
        timedOut,
        stdout: out.text,
        stderr: err.text,
        truncated: out.truncated || err.truncated,
        durationMs: Date.now() - startedAt,
        ...(spawnError ? { spawnError } : {}),
      });
    };

    child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', (error) => finish(null, null, error.message));
    child.on('close', (code, signal) => finish(code, signal));
  });
}
