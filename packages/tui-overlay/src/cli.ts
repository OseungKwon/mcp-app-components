#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startOverlayIpcServer } from './ipc.js';
import { runInteractiveOverlay } from './overlay-controller.js';
import { renderOverlayFrame, type OverlaySessionItem } from './renderer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ACTIVE_OVERLAY_POINTER = path.join(os.homedir(), '.agent-ui-runtime', 'active-overlay.json');

function writeActiveOverlayPointer(socketPath: string): void {
  try {
    fs.mkdirSync(path.dirname(ACTIVE_OVERLAY_POINTER), { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      ACTIVE_OVERLAY_POINTER,
      JSON.stringify({ socketPath, pid: process.pid, updatedAt: new Date().toISOString() }),
      { mode: 0o600 },
    );
  } catch {
    // ignore
  }
}

function clearActiveOverlayPointer(socketPath: string): void {
  try {
    const raw = fs.readFileSync(ACTIVE_OVERLAY_POINTER, 'utf-8');
    const parsed = JSON.parse(raw) as { socketPath?: string; pid?: number };
    if (parsed.socketPath === socketPath || parsed.pid === process.pid) {
      fs.unlinkSync(ACTIVE_OVERLAY_POINTER);
    }
  } catch {
    // ignore
  }
}

export function createDemoSessions(): OverlaySessionItem[] {
  return [
    {
      componentId: 'aws-cli-reviewer',
      title: 'AWS CLI Reviewer',
      sessionId: 'sess_aws_demo01',
      status: 'pending_approval',
      pendingPlan: {
        planId: 'plan_4a333633189489a790c859db',
        planHash: 'sha256:9f86d081884c7d659a2feaa0c55ad015',
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        reviewCard: {
          commandPreview: 'aws ec2 stop-instances --region ap-northeast-2 --target i-0abc1234',
          sideEffects: {
            value: [
              '대상 EC2 인스턴스(i-0abc1234)를 중지합니다.',
              '실행 중인 서비스 워크로드 및 인메모리 상태가 중단됩니다.',
            ],
            provenance: 'derived',
          },
          diff: {
            value: '- instance.state: "running"\n+ instance.state: "stopped"',
            provenance: 'estimated',
          },
          rollback: {
            value: 'aws ec2 start-instances --region ap-northeast-2 --target i-0abc1234',
            provenance: 'derived',
          },
          costEstimate: {
            value: '컴퓨팅 과금 중단 · EBS 볼륨 비용 유지 (정확한 과금 산출 불가)',
            provenance: 'unavailable',
          },
          risk: {
            level: 'high',
            reasons: ['프로덕션 가동 인스턴스 중지 작업'],
          },
        },
      },
    },
    {
      componentId: 'curl-viewer',
      title: 'cURL Viewer',
      sessionId: 'sess_curl_demo02',
      status: 'completed',
      summary: {
        method: 'GET',
        origin: 'https://httpbin.org',
        path: '/get?env=prod&limit=20',
        status: 200,
        statusText: 'OK',
        durationMs: 142,
        sizeBytes: 482,
        isTruncated: false,
        warningCount: 0,
        maskedFieldCount: 1,
      },
      latencyHistory: [310, 265, 240, 195, 210, 178, 155, 162, 148, 142],
      uiPayload: {
        request: {
          headers: [
            { key: 'Accept', value: 'application/json', masked: false },
            { key: 'Authorization', value: '••••••••', masked: true },
            { key: 'X-Trace-Id', value: 'trc_9a82f1b0', masked: false },
          ],
        },
        response: {
          bodyRaw: JSON.stringify(
            {
              status: 'ok',
              region: 'ap-northeast-2',
              items: [
                { id: 'ord_101', amount: 42000, paid: true },
                { id: 'ord_102', amount: 18500, paid: true },
              ],
              meta: { page: 1, total: 42, cached: false },
            },
            null,
            2,
          ),
        },
      },
    },
    {
      componentId: 'aws-cli-reviewer',
      title: 'AWS CLI Reviewer',
      sessionId: 'sess_aws_done03',
      status: 'completed',
      summary: {
        service: 'ec2',
        operation: 'start-instances',
        resourceId: 'i-0prev9876',
        region: 'ap-northeast-2',
        executed: true,
        requestId: 'poc_ec2_1797740996872',
        note: '승인 게이트 통과 및 실행 완료',
      },
      uiPayload: {
        output: 'Instance i-0prev9876 transitioned to pending -> running',
      },
    },
    {
      componentId: 'universal',
      title: 'Datadog · checkout-api APM',
      sessionId: 'sess_dd_demo04',
      status: 'completed',
      summary: {
        title: 'Datadog · checkout-api APM',
        status: 'warn',
        blockCount: 4,
      },
      uiPayload: {
        document: {
          title: 'Datadog · checkout-api APM',
          subtitle: 'last 1h · prod-ap-northeast-2',
          status: 'warn',
          tags: [
            { label: 'datadog', tone: 'purple' },
            { label: 'prod', tone: 'amber' },
          ],
          meta: [
            { key: 'Service', value: 'checkout-api' },
            { key: 'Env', value: 'prod-ap-northeast-2' },
            { key: 'Deploy', value: 'v2.14.3 (18m ago)' },
            { key: 'Monitor', value: 'P99 Latency > 300ms' },
          ],
          blocks: [
            {
              type: 'chart',
              title: 'apm/latency_ms (p99 / p95 / p50)',
              unit: 'ms',
              series: [
                { label: 'p99', color: 'red', values: [185, 192, 210, 248, 312, 385, 420, 398, 355, 342] },
                { label: 'p95', color: 'amber', values: [120, 128, 134, 152, 188, 215, 224, 210, 196, 188] },
                { label: 'p50', color: 'green', values: [42, 44, 45, 48, 52, 55, 58, 54, 51, 49] },
              ],
            },
            {
              type: 'kv',
              title: 'SLI Summary',
              items: [
                { key: 'Error Rate', value: '2.41% (threshold 1.0%)', tone: 'error' },
                { key: 'Throughput', value: '1,420 req/s', tone: 'ok' },
                { key: 'DB Pool Wait', value: '148ms avg (+92ms)', tone: 'warn' },
              ],
            },
            {
              type: 'table',
              title: 'Top Slow Endpoints',
              columns: ['Endpoint', 'P99', 'Err%', 'RPM'],
              rows: [
                ['POST /v1/checkout/confirm', '420ms', '3.8%', '410'],
                ['POST /v1/payments/capture', '365ms', '1.9%', '385'],
                ['GET /v1/orders/summary', '88ms', '0.1%', '625'],
              ],
            },
            {
              type: 'code',
              title: 'Recent Error Logs',
              language: 'log',
              content:
                '14:18:02 ERROR [checkout-api] PG pool exhausted after 150ms (active=50/50)\n14:18:04 WARN  [checkout-api] Retry #1 for order_id=ord_98231\n14:18:05 INFO  [checkout-api] Circuit breaker state=HALF_OPEN',
            },
          ],
        },
      },
    },
  ];
}

async function runWrappedCommand(cmdArgs: string[]): Promise<void> {
  const socketPath = path.join(os.tmpdir(), `agent-ui-overlay-${process.pid}.sock`);
  const sessionHistory: OverlaySessionItem[] = [];

  // dist/cli.js 기준으로 src/pty-host.py 경로 찾기
  const ptyHostPath = path.resolve(__dirname, '..', 'src', 'pty-host.py');

  const child = spawn('python3', [ptyHostPath, ...cmdArgs], {
    stdio: 'inherit',
    env: {
      ...process.env,
      AGENT_UI_OVERLAY_SOCK: socketPath,
    },
  });

  const ipcServer = await startOverlayIpcServer(socketPath, async (req) => {
    // 최신 세션 목록 갱신 (중복 sessionId 덮어쓰기)
    const idx = sessionHistory.findIndex(
      (s) => s.componentId === req.session.componentId && s.sessionId === req.session.sessionId,
    );
    if (idx >= 0) {
      sessionHistory[idx] = req.session;
    } else {
      sessionHistory.unshift(req.session);
    }

    // 1) 자식 PTY 포워딩 일시 정지
    try {
      child.kill('SIGUSR1');
    } catch {
      // ignore
    }

    try {
      // 2) 현재 터미널(/dev/tty) Alternate Screen에 24-bit TrueColor 오버레이 렌더링
      const decision = await runInteractiveOverlay([...sessionHistory], 0);
      return decision;
    } finally {
      // 3) 자식 PTY 포워딩 재개 + SIGWINCH 복원
      try {
        child.kill('SIGUSR2');
      } catch {
        // ignore
      }
    }
  });

  // 백그라운드 데몬(예: Antigravity LS)이 띄운 MCP 서버도 현재 활성 터미널 오버레이를 찾을 수 있도록 포인터 기록
  writeActiveOverlayPointer(socketPath);

  const cleanupPointer = () => clearActiveOverlayPointer(socketPath);
  process.once('SIGINT', cleanupPointer);
  process.once('SIGTERM', cleanupPointer);

  const exitCode = await new Promise<number>((resolve) => {
    child.once('exit', (code) => resolve(code ?? 0));
  });

  cleanupPointer();
  await ipcServer.close();
  process.exit(exitCode);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.includes('--preview')) {
    const cols = Number(process.env.COLUMNS) || 120;
    const rows = Number(process.env.LINES) || 32;
    const tabIdx = args.includes('--datadog') ? 3 : args.includes('--curl') ? 1 : 0;
    const frame = renderOverlayFrame(
      {
        sessions: createDemoSessions(),
        selectedSessionIndex: tabIdx,
        activePane: 'center',
        centerTab: 1,
        scrollOffset: 0,
      },
      cols,
      rows,
    );
    process.stdout.write(`${frame}\n`);
    return;
  }

  if (args.includes('--demo')) {
    const decision = await runInteractiveOverlay(createDemoSessions(), 0);
    process.stdout.write(`\n[agent-ui-overlay demo] 선택 결과: ${JSON.stringify(decision)}\n`);
    return;
  }

  const sepIdx = args.indexOf('--');
  const cmdArgs = sepIdx >= 0 ? args.slice(sepIdx + 1) : args;
  if (cmdArgs.length === 0) {
    process.stderr.write(
      [
        '사용법:',
        '  agent-ui-overlay --demo                 # 24-bit TrueColor TUI 인터랙티브 데모 실행',
        '  agent-ui-overlay --preview [--curl|--datadog] # 정적 프레임 스냅샷 출력',
        '  agent-ui-overlay -- <cli> [args...]     # claude / codex / gemini 를 단일 터미널 오버레이로 래핑',
      ].join('\n') + '\n',
    );
    process.exit(1);
  }

  await runWrappedCommand(cmdArgs);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  void main();
}
