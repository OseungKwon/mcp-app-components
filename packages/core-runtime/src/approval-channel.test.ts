import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { tryResolveApprovalInTerminal } from './adapters/approval-channel.js';
import type { PendingPlanPayload } from './protocol.js';

process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY = '1';

const plan = (msFromNow: number) =>
  ({
    planId: 'plan_x',
    planHash: 'hmac-sha256:abc',
    expiresAt: new Date(Date.now() + msFromNow).toISOString(),
    reviewCard: {
      commandPreview: 'echo hi',
      sideEffects: { value: [], provenance: 'derived' },
      rollback: { value: '없음', provenance: 'derived' },
      risk: { level: 'low', reasons: [] },
    },
  }) as unknown as PendingPlanPayload;

const fakeServer = (elicitInput: (params: unknown, options?: { timeout?: number }) => Promise<unknown>) =>
  ({ server: { elicitInput } }) as unknown as McpServer;

const caps = { supportsUi: false, supportsElicitation: true } as never;

test('terminal approval waits until the plan expires, not the SDK default 60 seconds', async () => {
  let seen: number | undefined;
  let schema: unknown;
  const server = fakeServer(async (p, options) => {
    seen = options?.timeout;
    schema = (p as { requestedSchema: unknown }).requestedSchema;
    return { action: 'accept' };
  });
  const res = await tryResolveApprovalInTerminal({ server, capabilities: caps, componentId: 'c', title: 't', sessionId: 's', pendingPlan: plan(10 * 60_000) });
  assert.equal(res.outcome, 'approve', 'Accept만으로 승인돼야 한다');
  assert.deepEqual(schema, { type: 'object', properties: {} }, '호스트마다 그리는 방식이 다른 입력 항목을 두지 않는다');
  assert.ok(seen !== undefined && seen > 9 * 60_000, `timeout은 만료까지 남은 시간이어야 한다 (받은 값: ${seen})`);
});

test('an approval prompt left open past expiry ends as cancelled, not as a dead-end pending plan', async () => {
  const server = fakeServer(async () => {
    throw new McpError(ErrorCode.RequestTimeout, 'Request timed out');
  });
  const res = await tryResolveApprovalInTerminal({ server, capabilities: caps, componentId: 'c', title: 't', sessionId: 's', pendingPlan: plan(1_000) });
  assert.equal(res.outcome, 'cancel');
  assert.ok(res.outcome === 'cancel' && res.reason?.includes('유효 시간이 지나'));

  const rejecting = fakeServer(async () => {
    throw new McpError(ErrorCode.MethodNotFound, 'no elicitation');
  });
  const other = await tryResolveApprovalInTerminal({ server: rejecting, capabilities: caps, componentId: 'c', title: 't', sessionId: 's', pendingPlan: plan(60_000) });
  assert.equal(other.outcome, 'pending', '시간 초과가 아닌 오류는 기존처럼 대기로 둔다');
});
