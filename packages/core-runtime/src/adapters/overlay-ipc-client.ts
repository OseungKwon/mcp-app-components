import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type {
  OverlayDecision,
  OverlayIpcRequest,
  OverlayIpcResponse,
} from '../protocol.js';

export type { OverlayDecision as OverlayClientDecision, OverlayIpcRequest as OverlayClientPayload };

const ACTIVE_OVERLAY_POINTER = path.join(os.homedir(), '.agent-ui-runtime', 'active-overlay.json');

/**
 * 활성 터미널 오버레이 소켓 경로를 탐색한다.
 * 1) 환경변수 AGENT_UI_OVERLAY_SOCK (자식 프로세스 상속 시)
 * 2) ~/.agent-ui-runtime/active-overlay.json (백그라운드 데몬/LS가 MCP 서버를 띄우는 호스트용)
 */
export function resolveActiveOverlaySocket(explicitSocketPath?: string): string | null {
  const fromEnv = explicitSocketPath ?? process.env.AGENT_UI_OVERLAY_SOCK;
  if (fromEnv === 'off') {
    return null;
  }
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  if (process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY === '1') {
    return null;
  }

  try {
    const raw = fs.readFileSync(ACTIVE_OVERLAY_POINTER, 'utf-8');
    const parsed = JSON.parse(raw) as { socketPath?: string; pid?: number };
    if (!parsed.socketPath || !fs.existsSync(parsed.socketPath)) return null;
    if (typeof parsed.pid === 'number') {
      try {
        process.kill(parsed.pid, 0);
      } catch {
        return null;
      }
    }
    return parsed.socketPath;
  } catch {
    return null;
  }
}

/**
 * 단일 터미널 PTY 오버레이 래퍼에 24-bit TUI 오픈을 요청한다.
 * 활성 오버레이가 없거나 연결할 수 없으면 null을 반환해 Elicitation/Markdown/브라우저 폴백으로 넘어가게 한다.
 */
export async function tryRequestTerminalOverlay(
  payload: OverlayIpcRequest,
  explicitSocketPath?: string,
  timeoutMs = 120_000,
): Promise<OverlayDecision | null> {
  const socketPath = resolveActiveOverlaySocket(explicitSocketPath);
  if (!socketPath) return null;

  return await new Promise<OverlayDecision | null>((resolve) => {
    const socket = net.createConnection({ path: socketPath });
    let buffer = '';
    let settled = false;

    const finish = (val: OverlayDecision | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };

    const timer = setTimeout(() => {
      socket.destroy();
      finish(null);
    }, timeoutMs);
    timer.unref();

    socket.setEncoding('utf-8');
    socket.once('connect', () => {
      socket.write(`${JSON.stringify(payload)}\n`);
    });
    socket.on('data', (chunk) => {
      buffer += chunk;
      const nlIdx = buffer.indexOf('\n');
      if (nlIdx === -1) return;
      const line = buffer.slice(0, nlIdx);
      socket.end();
      try {
        const parsed = JSON.parse(line) as Partial<OverlayIpcResponse>;
        finish(parsed.decision ?? { action: 'close' });
      } catch {
        finish(null);
      }
    });
    socket.once('error', () => {
      finish(null);
    });
  });
}
