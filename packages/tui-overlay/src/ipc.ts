import fs from 'node:fs';
import net from 'node:net';
import type {
  OverlayDecision,
  OverlayIpcRequest,
  OverlayIpcResponse,
} from '@agent-ui/core-runtime/protocol';

export type { OverlayIpcRequest, OverlayIpcResponse };

export interface OverlayIpcServer {
  socketPath: string;
  close: () => Promise<void>;
}

/**
 * 래퍼 프로세스 측 Unix Domain Socket IPC 서버 (chmod 0600 소유자 전용)
 */
export async function startOverlayIpcServer(
  socketPath: string,
  handler: (req: OverlayIpcRequest) => Promise<OverlayDecision>,
): Promise<OverlayIpcServer> {
  try {
    fs.unlinkSync(socketPath);
  } catch {
    // ignore
  }

  // 동시 오버레이 요청을 직렬화하기 위한 큐
  let queue: Promise<unknown> = Promise.resolve();

  const server = net.createServer((socket) => {
    let buffer = '';
    socket.setEncoding('utf-8');
    socket.on('data', (chunk) => {
      buffer += chunk;
      const nlIdx = buffer.indexOf('\n');
      if (nlIdx === -1) return;
      const line = buffer.slice(0, nlIdx);
      buffer = buffer.slice(nlIdx + 1);

      let parsed: OverlayIpcRequest;
      try {
        parsed = JSON.parse(line) as OverlayIpcRequest;
      } catch {
        socket.end(`${JSON.stringify({ decision: { action: 'close' }, error: 'Invalid JSON' })}\n`);
        return;
      }

      const task = queue.then(async () => {
        try {
          const decision = await handler(parsed);
          const resp: OverlayIpcResponse = { decision };
          socket.end(`${JSON.stringify(resp)}\n`);
        } catch (err) {
          const resp: OverlayIpcResponse = {
            decision: { action: 'close' },
            error: err instanceof Error ? err.message : String(err),
          };
          socket.end(`${JSON.stringify(resp)}\n`);
        }
      });
      queue = task.catch(() => undefined);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => {
      try {
        fs.chmodSync(socketPath, 0o600);
      } catch {
        // ignore
      }
      resolve();
    });
  });

  return {
    socketPath,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      try {
        fs.unlinkSync(socketPath);
      } catch {
        // ignore
      }
    },
  };
}
