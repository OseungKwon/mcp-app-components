import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { renderBrailleChart, stripAnsi } from './braille-chart.js';
import { tryRequestTerminalOverlay } from '@agent-ui/core-runtime';
import { createDemoSessions } from './cli.js';
import { startOverlayIpcServer } from './ipc.js';
import { normalizeOverlayKey } from './overlay-controller.js';
import { renderOverlayFrame } from './renderer.js';

test('renderBrailleChart draws Unicode Braille curves with 24-bit TrueColor ANSI', () => {
  const lines = renderBrailleChart({
    title: 'http/latency_ms',
    unit: 'ms',
    width: 48,
    height: 8,
    series: [
      { label: 'total', color: [80, 212, 128], values: [300, 240, 180, 140, 120] },
      { label: 'ttfb', color: [242, 201, 76], values: [210, 160, 120, 95, 80] },
    ],
  });

  const joined = lines.join('\n');
  assert.ok(/\x1b\[38;2;80;212;128m/.test(joined), 'must include 24-bit green ANSI');
  assert.ok(/[\u2801-\u28ff]/.test(stripAnsi(joined)), 'must include Unicode Braille dots');
  assert.ok(stripAnsi(joined).includes('http/latency_ms'));
});

test('renderOverlayFrame renders 3-pane AWS approval and cURL Braille views', () => {
  const sessions = createDemoSessions();

  const awsFrame = renderOverlayFrame(
    {
      sessions,
      selectedSessionIndex: 0,
      activePane: 'center',
      centerTab: 1,
      scrollOffset: 0,
    },
    120,
    30,
  );
  const awsPlain = stripAnsi(awsFrame);
  assert.ok(awsPlain.includes('Sessions'));
  assert.ok(awsPlain.includes('AWS CLI Reviewer'));
  assert.ok(awsPlain.includes('Overview'));
  assert.ok(awsPlain.includes('Enter: 승인 및 1회 실행'));

  const curlFrame = renderOverlayFrame(
    {
      sessions,
      selectedSessionIndex: 1,
      activePane: 'center',
      centerTab: 1,
      scrollOffset: 0,
    },
    120,
    30,
  );
  const curlPlain = stripAnsi(curlFrame);
  assert.ok(curlPlain.includes('http/latency_ms'));
  assert.ok(/[\u2801-\u28ff]/.test(curlPlain));
  assert.ok(curlPlain.includes('Response Body Preview'));

  const ddFrame = renderOverlayFrame(
    {
      sessions,
      selectedSessionIndex: 3,
      activePane: 'center',
      centerTab: 1,
      scrollOffset: 0,
    },
    130,
    36,
  );
  const ddPlain = stripAnsi(ddFrame);
  assert.ok(ddPlain.includes('Datadog · checkout-api APM'));
  assert.ok(ddPlain.includes('apm/latency_ms'));
  assert.ok(/[\u2801-\u28ff]/.test(ddPlain));
  assert.ok(ddPlain.includes('Top Slow Endpoints'));
  assert.ok(ddPlain.includes('Document Meta'));
  assert.ok(ddPlain.includes('datadog'));
});

test('Overlay Unix socket IPC round-trips session payload and user decision', async () => {
  const sockPath = path.join(os.tmpdir(), `agent-ui-ipc-test-${process.pid}-${Date.now()}.sock`);
  const demo = createDemoSessions()[0]!;

  const server = await startOverlayIpcServer(sockPath, async (req) => {
    assert.equal(req.type, 'open_overlay');
    assert.equal(req.session.componentId, 'aws-cli-reviewer');
    return {
      action: 'approve',
      planId: req.session.pendingPlan!.planId,
      planHash: req.session.pendingPlan!.planHash,
    };
  });

  try {
    const decision = await tryRequestTerminalOverlay(
      {
        type: 'open_overlay',
        session: demo,
      },
      sockPath,
    );
    assert.ok(decision);
    assert.equal(decision.action, 'approve');
    if (decision.action === 'approve') {
      assert.equal(decision.planId, demo.pendingPlan!.planId);
    }
  } finally {
    await server.close();
  }
});

test('normalizeOverlayKey handles raw ANSI, Kitty CSI u, and xterm modifyOtherKeys sequences', () => {
  assert.equal(normalizeOverlayKey('\x1b'), 'close');
  assert.equal(normalizeOverlayKey('\x1b[27u'), 'close');
  assert.equal(normalizeOverlayKey('\x1b[27;1u'), 'close');
  assert.equal(normalizeOverlayKey('\x1b[27;1:1u'), 'close');
  assert.equal(normalizeOverlayKey('\x1b[99;5u'), 'close');
  assert.equal(normalizeOverlayKey('q'), 'close');
  assert.equal(normalizeOverlayKey('\x1b[113u'), 'close');
  assert.equal(normalizeOverlayKey('\x1b[13u'), 'enter');
  assert.equal(normalizeOverlayKey('\x1b[9u'), 'tab');
  assert.equal(normalizeOverlayKey('\x1b[A'), 'up');
  assert.equal(normalizeOverlayKey('\x1b[B'), 'down');
});

test('renderOverlayFrame shows custom reviewCard.details in the approval view', () => {
  const frame = renderOverlayFrame(
    {
      sessions: [
        {
          componentId: 'sg-approval',
          title: 'SG Approval',
          sessionId: 's1',
          status: 'pending_approval',
          pendingPlan: {
            planId: 'plan_1',
            planHash: 'hmac-sha256:abcdef0123456789abcdef',
            expiresAt: '2026-12-21T10:00:00.000Z',
            reviewCard: {
              commandPreview: 'aws ec2 authorize-security-group-ingress --group-id sg-1',
              sideEffects: { value: ['인바운드 허용'], provenance: 'derived' },
              risk: { level: 'high', reasons: ['보안그룹 변경'] },
              details: [{ type: 'kv', title: '대상', items: [{ key: '계정', value: 'prod-123' }] }],
            },
          },
        },
      ],
      selectedSessionIndex: 0,
      activePane: 'center',
      centerTab: 1,
      scrollOffset: 0,
    },
    140,
    40,
  );
  const plain = stripAnsi(frame);
  assert.ok(plain.includes('prod-123'), plain);
  assert.ok(plain.includes('Enter: 승인 및 1회 실행'));
});
