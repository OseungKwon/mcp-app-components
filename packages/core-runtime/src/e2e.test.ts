import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema, ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';

process.env.MCP_APP_COMPONENTS_LANG = 'ko';
import { z } from 'zod';
import { loadComponentsFromDisk } from './component-loader.js';
import { createAgentUiRuntimeServer } from './server.js';
import type { AnyComponentDefinition } from './types.js';

// 테스트가 사용자의 실제 실행 중인 터미널 오버레이 포인터 파일에 연결되지 않도록 격리
process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY = '1';
// 사용자의 실제 ~/.mcp-app-components 컴포넌트가 테스트에 섞이지 않도록 격리
process.env.MCP_APP_COMPONENTS_HOME = path.join(os.tmpdir(), 'mcp-app-components-test-empty-home');
delete process.env.MCP_APP_COMPONENTS_PATH;

async function connectTestPair(clientCaps: Record<string, unknown>) {
  const components = await loadComponentsFromDisk();
  const runtime = createAgentUiRuntimeServer(components);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  const client = new Client(
    { name: 'test-mcp-host', version: '1.0.0' },
    { capabilities: clientCaps as never },
  );

  await Promise.all([
    runtime.server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  return {
    client,
    runtime,
    close: async () => {
      await client.close();
      await runtime.server.close();
    },
  };
}

test('E2E GUI host: capability negotiation, tools/resources, approval gate, and session sync', async () => {
  const pair = await connectTestPair({
    extensions: {
      'io.modelcontextprotocol/ui': {
        mimeTypes: [RESOURCE_MIME_TYPE],
      },
    },
  });

  try {
    const toolsResp = await pair.client.listTools();
    const byName = new Map(toolsResp.tools.map((t) => [t.name, t]));

    assert.ok(byName.has('command_review'));
    assert.ok(byName.has('approve_action_plan'));
    assert.ok(byName.has('cancel_action_plan'));
    assert.ok(byName.has('get_ui_payload'));
    assert.ok(byName.has('ui_state'));

    // 읽기 전용 UI 도구에는 MCP 표준 readOnlyHint annotations가 붙어야 함
    for (const roTool of ['view', 'settings', 'ui_state', 'get_ui_payload']) {
      assert.equal(byName.get(roTool)?.annotations?.readOnlyHint, true, `${roTool} should be readOnlyHint: true`);
    }
    assert.notEqual(byName.get('command_review')?.annotations?.readOnlyHint, true);

    // LLM 입력 스키마에 confirmed 및 openInBrowser 플래그가 없어야 함
    for (const toolName of ['command_review']) {
      const props = (byName.get(toolName)?.inputSchema.properties ?? {}) as Record<string, unknown>;
      assert.equal('confirmed' in props, false, `${toolName} must not expose confirmed`);
      assert.equal('openInBrowser' in props, false, `${toolName} must not expose openInBrowser`);
    }

    // UI 전용 도구 visibility 확인
    assert.deepEqual(
      (byName.get('approve_action_plan')?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility,
      ['app'],
    );
    assert.deepEqual(
      (byName.get('cancel_action_plan')?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility,
      ['app'],
    );

    // ui:// 리소스 반환 확인
    const res = await pair.client.readResource({ uri: 'ui://command-reviewer/view.html' });
    assert.equal(res.contents[0]?.mimeType, RESOURCE_MIME_TYPE);
    assert.ok(typeof res.contents[0]?.text === 'string' && res.contents[0].text.includes('<!doctype html>'));

    // 1단계: 명령 실행 제안 → 승인 대기
    const proposeRes = await pair.client.callTool({
      name: 'command_review',
      arguments: {
        command: 'kubectl rollout restart deployment/api -n production',
        title: '프로덕션 API 재시작',
        dryRun: true,
        sessionId: 'e2e-cmd-1',
      },
    });
    const structured = proposeRes.structuredContent as {
      status: string;
      planId: string;
      riskLevel: string;
    };
    const metaPayload = (proposeRes._meta as {
      agentUiPayload?: {
        pendingPlan?: { planId: string; planHash: string; reviewCard: { rollback?: { value: string | null } } };
      };
    }).agentUiPayload;

    assert.equal(structured.status, 'pending_approval');
    assert.equal(structured.riskLevel, 'high');
    const proposeText = (proposeRes.content as Array<{ text: string }>)[0]?.text ?? '';
    assert.equal(proposeText.includes('╭─'), false, 'GUI host must receive compact text, not terminal box');
    assert.ok(metaPayload?.pendingPlan?.planHash.startsWith('hmac-sha256:'));
    assert.ok(metaPayload?.pendingPlan?.reviewCard.rollback?.value?.includes('rollout undo'));

    const { planId, planHash } = metaPayload!.pendingPlan!;

    // 2단계: 위조된 planHash 차단
    const tampered = await pair.client.callTool({
      name: 'approve_action_plan',
      arguments: { planId, planHash: 'sha256:deadbeef' },
    });
    assert.equal(tampered.isError, true);

    // 3단계: 정상 1회 승인 실행
    const approved = await pair.client.callTool({
      name: 'approve_action_plan',
      arguments: { planId, planHash },
    });
    assert.equal(approved.isError, undefined);
    assert.equal((approved.structuredContent as { executed: boolean }).executed, true);

    // 4단계: 동일 계획 중복 실행 차단
    const replay = await pair.client.callTool({
      name: 'approve_action_plan',
      arguments: { planId, planHash },
    });
    assert.equal(replay.isError, true);

    // 5단계: get_ui_session_state 역동기화 확인
    const stateRes = await pair.client.callTool({
      name: 'ui_state',
      arguments: { componentId: 'command-reviewer', sessionId: 'e2e-cmd-1' },
    });
    const stateText = (stateRes.content as Array<{ text: string }>)[0]?.text ?? '';
    const parsedState = JSON.parse(stateText) as { status: string; summary: { executed: boolean } };
    assert.equal(parsedState.status, 'completed');
    assert.equal(parsedState.summary.executed, true);
  } finally {
    await pair.close();
  }
});

test('E2E CLI host (no UI, no elicitation): returns Unicode terminal card fallback', async () => {
  const pair = await connectTestPair({});
  try {
    const res = await pair.client.callTool({
      name: 'command_review',
      arguments: {
        command: 'terraform destroy -auto-approve',
        dryRun: true,
      },
    });
    const text = (res.content as Array<{ text: string }>)[0]?.text ?? '';
    assert.ok(text.includes('╭─ [CRITICAL] Command Reviewer · 사용자 승인 대기'));
    assert.ok(text.includes('자동 롤백 불가'));
    assert.ok(text.includes('agent-ui-overlay'));
    assert.equal(/\u001b\[/.test(text), false);
  } finally {
    await pair.close();
  }
});

test('E2E CLI host (no UI): model cannot self-approve via approve_action_plan even with the correct planHash', async () => {
  const pair = await connectTestPair({});
  try {
    // UI 확장이 없는 호스트는 visibility ["app"]을 해석하지 않아 도구가 모델에 그대로 보인다
    const toolNames = (await pair.client.listTools()).tools.map((t) => t.name);
    assert.ok(toolNames.includes('approve_action_plan'));

    const res = await pair.client.callTool({
      name: 'command_review',
      arguments: { command: 'echo should-not-run', dryRun: true },
    });
    const { planId } = res.structuredContent as { planId: string };
    // 모델이 공개 코드로 해시를 재계산했거나 어떤 경로로든 알아낸 최악의 경우를 가정
    const planHash = pair.runtime.planStore.get(planId)!.planHash;

    const selfApprove = await pair.client.callTool({
      name: 'approve_action_plan',
      arguments: { planId, planHash },
    });
    assert.equal(selfApprove.isError, true);
    assert.equal(pair.runtime.planStore.get(planId)?.status, 'pending');

    const catalogMutation = await pair.client.callTool({
      name: 'manage_component_catalog',
      arguments: { action: 'disable', componentId: 'command-reviewer' },
    });
    assert.equal(catalogMutation.isError, true);
  } finally {
    await pair.close();
  }
});

test('E2E CLI host with MCP Elicitation: command_review title and reason lead the prompt instead of the component name', async () => {
  const pair = await connectTestPair({ elicitation: { form: {} } });
  let receivedMessage = '';
  pair.client.setRequestHandler(ElicitRequestSchema, async (req) => {
    receivedMessage = req.params.message;
    return { action: 'decline' };
  });

  try {
    await pair.client.callTool({
      name: 'command_review',
      arguments: {
        command:
          'unset AWS_ACCESS_KEY_ID; export AWS_PROFILE=mfa && aws iam create-role --role-name demo-deploy --assume-role-policy-document file:///tmp/trust.json && aws iam put-role-policy --role-name demo-deploy --policy-name demo --policy-document file:///tmp/policy.json',
        title: '[2/4] 배포 역할 생성',
        reason: '스택 배포에 쓸 역할을 만든다. 권한은 이름이 demo 로 시작하는 리소스로만 묶는다.',
        affectedResources: ['IAM 역할 demo-deploy (신규)'],
        rollbackCommand: 'aws iam delete-role --role-name demo-deploy',
        dryRun: true,
        sessionId: 'e2e-elicit-title',
      },
    });

    const lines = receivedMessage.split('\n');
    // 호스트가 앞 몇 줄만 보여 줘도 무엇을 왜 하는지가 보여야 한다
    assert.ok(lines[0]?.startsWith('[MEDIUM] [2/4] 배포 역할 생성 — 스택 배포에 쓸 역할을 만든다.'), lines[0]);
    assert.ok(lines[1]?.includes('롤백 있음 (에이전트 제공)'), lines[1]);
    assert.ok(lines[2]?.startsWith('실행: unset AWS_ACCESS_KEY_ID'), lines[2]);
    // 영향 대상 · 롤백은 긴 명령 원문보다 앞에 온다
    const commandAt = receivedMessage.indexOf('  $ unset');
    assert.ok(commandAt > 0);
    assert.ok(receivedMessage.indexOf('영향 대상: IAM 역할 demo-deploy (신규)') < commandAt);
    assert.ok(receivedMessage.indexOf('롤백: aws iam delete-role --role-name demo-deploy') < commandAt);
    assert.ok(receivedMessage.indexOf('AI 설명: 스택 배포에 쓸 역할을 만든다.') < commandAt);
    // 영향 대상은 일반 경고(복합 셸 연산자)보다 먼저 나온다
    assert.ok(receivedMessage.indexOf('영향 대상:') < receivedMessage.indexOf('여러 명령이 연쇄 실행'));
  } finally {
    await pair.close();
  }
});

test('E2E CLI host with MCP Elicitation: accept (confirm=true) executes plan in one turn', async () => {
  const pair = await connectTestPair({
    elicitation: { form: {} },
  });
  let receivedMessage = '';
  pair.client.setRequestHandler(ElicitRequestSchema, async (req) => {
    receivedMessage = req.params.message;
    return {
      action: 'accept',
      content: { confirm: true },
    };
  });

  try {
    const res = await pair.client.callTool({
      name: 'command_review',
      arguments: {
        command: 'kubectl rollout restart deployment/api -n production',
        dryRun: true,
        sessionId: 'e2e-elicit-ok',
      },
    });

    assert.ok(receivedMessage.includes('[HIGH] Command Review — 실행: kubectl rollout restart'));
    assert.ok(receivedMessage.includes('kubectl rollout restart'));

    const text = (res.content as Array<{ text: string }>)[0]?.text ?? '';
    assert.ok(text.includes('Command Review'));
    assert.equal((res.structuredContent as { executed: boolean }).executed, true);

    const stateRes = await pair.client.callTool({
      name: 'ui_state',
      arguments: { componentId: 'command-reviewer', sessionId: 'e2e-elicit-ok' },
    });
    const parsed = JSON.parse((stateRes.content as Array<{ text: string }>)[0]?.text ?? '{}') as {
      status: string;
      summary: { executed: boolean };
    };
    assert.equal(parsed.status, 'completed');
    assert.equal(parsed.summary.executed, true);
  } finally {
    await pair.close();
  }
});

test('E2E CLI host with MCP Elicitation: decline cancels plan safely', async () => {
  const pair = await connectTestPair({
    elicitation: { form: {} },
  });
  pair.client.setRequestHandler(ElicitRequestSchema, async () => ({
    action: 'decline',
  }));

  try {
    const res = await pair.client.callTool({
      name: 'command_review',
      arguments: {
        command: 'terraform destroy -auto-approve',
        dryRun: true,
        sessionId: 'e2e-elicit-cancel',
      },
    });

    const text = (res.content as Array<{ text: string }>)[0]?.text ?? '';
    assert.ok(text.includes('[CANCELLED] command-reviewer · 실행 취소됨'));
    assert.ok(text.includes('거절했습니다'));
    assert.equal((res.structuredContent as { status: string }).status, 'cancelled');

    const stateRes = await pair.client.callTool({
      name: 'ui_state',
      arguments: { componentId: 'command-reviewer', sessionId: 'e2e-elicit-cancel' },
    });
    const parsed = JSON.parse((stateRes.content as Array<{ text: string }>)[0]?.text ?? '{}') as {
      status: string;
    };
    assert.equal(parsed.status, 'cancelled');
  } finally {
    await pair.close();
  }
});

test('E2E CLI host with MCP Elicitation: error falls back to pending approval card', async () => {
  const pair = await connectTestPair({
    elicitation: { form: {} },
  });
  pair.client.setRequestHandler(ElicitRequestSchema, async () => {
    throw new Error('host elicitation unavailable');
  });

  try {
    const res = await pair.client.callTool({
      name: 'command_review',
      arguments: {
        command: 'kubectl rollout restart deployment/api -n production',
        dryRun: true,
      },
    });

    const text = (res.content as Array<{ text: string }>)[0]?.text ?? '';
    assert.equal((res.structuredContent as { status: string }).status, 'pending_approval');
    assert.ok(text.includes('╭─ [HIGH] Command Reviewer · 사용자 승인 대기'));
    assert.ok(text.includes('agent-ui-overlay'));
  } finally {
    await pair.close();
  }
});

test('E2E GUI host with both UI and Elicitation: prioritizes MCP Apps UI over Elicitation', async () => {
  const pair = await connectTestPair({
    elicitation: { form: {} },
    extensions: {
      'io.modelcontextprotocol/ui': {
        mimeTypes: [RESOURCE_MIME_TYPE],
      },
    },
  });
  let elicitCalled = false;
  pair.client.setRequestHandler(ElicitRequestSchema, async () => {
    elicitCalled = true;
    return { action: 'accept', content: { confirm: true } };
  });

  try {
    const res = await pair.client.callTool({
      name: 'command_review',
      arguments: {
        command: 'kubectl rollout restart deployment/api -n production',
        dryRun: true,
      },
    });
    assert.equal(elicitCalled, false);
    assert.equal((res.structuredContent as { status: string }).status, 'pending_approval');
  } finally {
    await pair.close();
  }
});

test('E2E standard MCP Apps metadata: tools use host-agnostic ui.resourceUri and handle empty {} launch safely', async () => {
  const pair = await connectTestPair({
    extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [RESOURCE_MIME_TYPE] } },
  });
  try {
    const toolsResp = await pair.client.listTools();
    const cmdTool = toolsResp.tools.find((t) => t.name === 'command_review');
    const uiMeta = (cmdTool?._meta as { ui?: { resourceUri?: string; visibility?: string[] } } | undefined)?.ui;
    assert.equal(uiMeta?.resourceUri, 'ui://command-reviewer/view.html');
    assert.deepEqual(uiMeta?.visibility, ['model', 'app']);

    const emptyCmd = await pair.client.callTool({ name: 'command_review', arguments: {} });
    assert.equal(emptyCmd.isError, undefined);
    assert.equal((emptyCmd.structuredContent as { status: string }).status, 'empty');
  } finally {
    await pair.close();
  }
});

test('E2E CLI host with AGENT_UI_OVERLAY_SOCK: approves plan via single-terminal TUI IPC', async () => {
  const sockPath = path.join(os.tmpdir(), `agent-ui-e2e-overlay-${process.pid}-${Date.now()}.sock`);
  let receivedTitle = '';

  const ipcServer = net.createServer((socket) => {
    let buf = '';
    socket.setEncoding('utf-8');
    socket.on('data', (chunk) => {
      buf += chunk;
      const nl = buf.indexOf('\n');
      if (nl === -1) return;
      const req = JSON.parse(buf.slice(0, nl)) as {
        session: { title: string; pendingPlan?: { planId: string; planHash: string } };
      };
      receivedTitle = req.session.title;
      const plan = req.session.pendingPlan!;
      socket.end(
        `${JSON.stringify({ decision: { action: 'approve', planId: plan.planId, planHash: plan.planHash } })}\n`,
      );
    });
  });

  await new Promise<void>((resolve) => ipcServer.listen(sockPath, () => resolve()));
  const prevSock = process.env.AGENT_UI_OVERLAY_SOCK;
  const prevDisable = process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY;
  delete process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY;
  process.env.AGENT_UI_OVERLAY_SOCK = sockPath;

  const pair = await connectTestPair({});
  try {
    const res = await pair.client.callTool({
      name: 'command_review',
      arguments: {
        command: 'kubectl rollout restart deployment/api -n production',
        dryRun: true,
        sessionId: 'e2e-overlay-1',
      },
    });
    assert.equal(receivedTitle, 'Command Review');
    assert.equal((res.structuredContent as { executed: boolean }).executed, true);
    const text = (res.content as Array<{ text: string }>)[0]?.text ?? '';
    assert.ok(text.includes('Command Review'));
  } finally {
    if (prevSock === undefined) delete process.env.AGENT_UI_OVERLAY_SOCK;
    else process.env.AGENT_UI_OVERLAY_SOCK = prevSock;
    if (prevDisable === undefined) delete process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY;
    else process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY = prevDisable;
    await pair.close();
    await new Promise<void>((resolve) => ipcServer.close(() => resolve()));
    try {
      fs.unlinkSync(sockPath);
    } catch {
      // ignore
    }
  }
});

test('E2E render_ui: works across GUI host, CLI Unicode card fallback, and CLI TUI overlay IPC', async () => {
  const sampleDoc = {
    title: 'Datadog · checkout-api APM',
    subtitle: 'last 1h · prod',
    status: 'warn' as const,
    tags: [{ label: 'datadog', tone: 'purple' as const }],
    meta: [{ key: 'Service', value: 'checkout-api' }],
    blocks: [
      {
        type: 'chart' as const,
        title: 'apm/latency_ms',
        unit: 'ms',
        series: [{ label: 'p99', color: 'red' as const, values: [180, 260, 410, 340] }],
      },
      {
        type: 'table' as const,
        title: 'Slow Endpoints',
        columns: ['Endpoint', 'P99'],
        rows: [['POST /v1/checkout/confirm', '410ms']],
      },
    ],
  };

  // 1) GUI host
  const guiPair = await connectTestPair({
    extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [RESOURCE_MIME_TYPE] } },
  });
  try {
    const tools = await guiPair.client.listTools();
    assert.ok(tools.tools.some((t) => t.name === 'view'));

    const res = await guiPair.client.callTool({ name: 'view', arguments: sampleDoc });
    const text = (res.content as Array<{ text: string }>)[0]?.text ?? '';
    assert.ok(text.includes('[WARN] Datadog · checkout-api APM'));
    const meta = res._meta as {
      ui?: { resourceUri?: string };
      agentUiPayload?: { componentId?: string; uiPayload?: { document?: { title?: string } } };
    };
    assert.equal(meta?.ui?.resourceUri, 'ui://universal/view.html');
    assert.equal(meta?.agentUiPayload?.componentId, 'universal');
    assert.equal(meta?.agentUiPayload?.uiPayload?.document?.title, 'Datadog · checkout-api APM');

    const htmlRes = await guiPair.client.readResource({ uri: 'ui://universal/view.html' });
    const html = (htmlRes.contents[0] as { text?: string })?.text ?? '';
    assert.ok(html.includes('<!doctype html>') || html.includes('<!DOCTYPE html>'));
  } finally {
    await guiPair.close();
  }

  // 2) CLI host without overlay -> Unicode card
  const cliPair = await connectTestPair({});
  try {
    const res = await cliPair.client.callTool({ name: 'view', arguments: sampleDoc });
    const text = (res.content as Array<{ text: string }>)[0]?.text ?? '';
    assert.ok(text.includes('**[WARN] ▲ Datadog · checkout-api APM**'));
    assert.ok(text.includes('apm/latency_ms [ms]'));
    assert.ok(text.includes('POST /v1/checkout/confirm'));
  } finally {
    await cliPair.close();
  }

  // 3) CLI host with overlay IPC -> forwards universal document
  const sockPath = path.join(os.tmpdir(), `agent-ui-e2e-render-ui-${process.pid}-${Date.now()}.sock`);
  let receivedDocTitle = '';
  const ipcServer = net.createServer((socket) => {
    let buf = '';
    socket.setEncoding('utf-8');
    socket.on('data', (chunk) => {
      buf += chunk;
      const nl = buf.indexOf('\n');
      if (nl === -1) return;
      const req = JSON.parse(buf.slice(0, nl)) as {
        session: { componentId: string; uiPayload?: { document?: { title?: string } } };
      };
      if (req.session.componentId === 'universal') {
        receivedDocTitle = req.session.uiPayload?.document?.title ?? '';
      }
      socket.end(`${JSON.stringify({ decision: { action: 'close' } })}\n`);
    });
  });

  await new Promise<void>((resolve) => ipcServer.listen(sockPath, () => resolve()));
  const prevSock = process.env.AGENT_UI_OVERLAY_SOCK;
  const prevDisable = process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY;
  delete process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY;
  process.env.AGENT_UI_OVERLAY_SOCK = sockPath;

  const overlayPair = await connectTestPair({});
  try {
    await overlayPair.client.callTool({ name: 'view', arguments: sampleDoc });
    assert.equal(receivedDocTitle, 'Datadog · checkout-api APM');
  } finally {
    if (prevSock === undefined) delete process.env.AGENT_UI_OVERLAY_SOCK;
    else process.env.AGENT_UI_OVERLAY_SOCK = prevSock;
    if (prevDisable === undefined) delete process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY;
    else process.env.AGENT_UI_DISABLE_OVERLAY_DISCOVERY = prevDisable;
    await overlayPair.close();
    await new Promise<void>((resolve) => ipcServer.close(() => resolve()));
    try {
      fs.unlinkSync(sockPath);
    } catch {
      // ignore
    }
  }
});

test('E2E custom Presenter component: Data-In, toUiDocument fallback, and submit_ui_action chaining', async () => {
  const customPresenter: AnyComponentDefinition = {
    id: 'issue-picker',
    title: 'Issue Picker',
    description: '외부 이슈 목록을 시각화하고 선택한 이슈를 에이전트로 반환합니다.',
    inputSchema: z.object({
      heading: z.string(),
      items: z.array(z.object({ id: z.string(), label: z.string() })),
      sessionId: z.string().optional(),
    }),
    uiEntryPath: '/nonexistent/view.html',
    toUiDocument: (ctx) => {
      const payload = ctx.uiPayload as { heading: string; items: Array<{ id: string; label: string }> } | undefined;
      if (!payload) return null;
      return {
        title: payload.heading,
        status: 'info',
        blocks: [
          {
            type: 'table',
            title: 'Issues',
            columns: ['ID', 'Label'],
            rows: payload.items.map((it) => [it.id, it.label]),
          },
        ],
      };
    },
  };

  const runtime = createAgentUiRuntimeServer([customPresenter]);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-cli', version: '1.0.0' }, { capabilities: {} as never });
  await Promise.all([runtime.server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const presenterTool = (await client.listTools()).tools.find((t) => t.name === 'issue_picker');
    assert.equal(presenterTool?.annotations?.readOnlyHint, true);

    // 1) Data-In: prepare/execute/formatTextSummary 없이도 toUiDocument로 유니코드 카드 자동 렌더링
    const openRes = await client.callTool({
      name: 'issue_picker',
      arguments: {
        heading: 'Sprint Backlog',
        items: [
          { id: 'JIRA-101', label: 'Fix checkout timeout' },
          { id: 'JIRA-102', label: 'Add retry metric' },
        ],
        sessionId: 'sess_picker_1',
      },
    });
    const text = (openRes.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
    assert.ok(text.includes('**[INFO] ○ Sprint Backlog**'));
    assert.ok(text.includes('JIRA-101'));

    // 2) Action-Out: UI에서 submit_ui_action 호출 → lastAction이 응답 및 세션에 기록
    const actionRes = await client.callTool({
      name: 'submit_ui_action',
      arguments: {
        componentId: 'issue-picker',
        sessionId: 'sess_picker_1',
        actionId: 'select_items',
        payload: { selectedIds: ['JIRA-101'] },
        note: '1개 이슈 선택',
      },
    });
    const actionMeta = (actionRes._meta as {
      agentUiPayload?: { lastAction?: { actionId: string; payload?: { selectedIds?: string[] } } };
    }).agentUiPayload;
    assert.equal(actionMeta?.lastAction?.actionId, 'select_items');
    assert.deepEqual(actionMeta?.lastAction?.payload?.selectedIds, ['JIRA-101']);

    // 3) 에이전트가 get_ui_session_state로 사용자 선택 결과를 회수해 다음 도구로 체이닝
    const stateRes = await client.callTool({
      name: 'ui_state',
      arguments: { componentId: 'issue-picker', sessionId: 'sess_picker_1' },
    });
    const stateJson = JSON.parse(
      (stateRes.content as Array<{ type: string; text: string }>)[0]?.text ?? '{}',
    ) as { lastAction?: { actionId: string; payload?: { selectedIds?: string[] } } };
    assert.equal(stateJson.lastAction?.actionId, 'select_items');
    assert.deepEqual(stateJson.lastAction?.payload?.selectedIds, ['JIRA-101']);
  } finally {
    await client.close();
    await runtime.server.close();
  }
});

test('E2E hot-reload: syncComponents dynamically adds/removes tools and emits tools/list_changed', async () => {
  const runtime = createAgentUiRuntimeServer([]);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-hot-reload', version: '1.0.0' }, { capabilities: {} as never });

  let listChangedCount = 0;
  client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
    listChangedCount += 1;
  });

  await Promise.all([runtime.server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const before = await client.listTools();
    assert.equal(before.tools.some((t) => t.name === 'open_live_widget'), false);

    const liveWidget: AnyComponentDefinition = {
      id: 'live-widget',
      title: 'Live Widget',
      description: '핫-리로드로 동적 추가된 컴포넌트',
      inputSchema: z.object({ message: z.string(), sessionId: z.string().optional() }),
      uiEntryPath: '/nonexistent/live-widget.html',
      toUiDocument: (ctx) => ({
        title: 'Live Widget',
        blocks: [{ type: 'callout', tone: 'ok', body: String((ctx.uiPayload as { message?: string })?.message ?? '') }],
      }),
    };

    const addDiff = runtime.syncComponents([liveWidget]);
    assert.deepEqual(addDiff.added, ['live-widget']);

    const afterAdd = await client.listTools();
    assert.equal(afterAdd.tools.some((t) => t.name === 'live_widget'), true);
    assert.ok(listChangedCount >= 1);

    const callRes = await client.callTool({
      name: 'live_widget',
      arguments: { message: 'hot-reload ok' },
    });
    const text = (callRes.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
    assert.ok(text.includes('hot-reload ok'));

    const removeDiff = runtime.syncComponents([]);
    assert.deepEqual(removeDiff.removed, ['live-widget']);
    const afterRemove = await client.listTools();
    assert.equal(afterRemove.tools.some((t) => t.name === 'live_widget'), false);
  } finally {
    await client.close();
    await runtime.server.close();
  }
});

test('E2E custom executor: core never masks secret values that contain command substitution', async () => {
  const preview = 'API_KEY=supersecret123 DEPLOY_TOKEN=$(id) ./deploy.sh';
  const customExecutor: AnyComponentDefinition = {
    id: 'deploy-card',
    title: 'Deploy Card',
    description: '커스텀 배포 승인 카드',
    inputSchema: z.object({ target: z.string(), sessionId: z.string().optional() }),
    uiEntryPath: '/nonexistent/view.html',
    extractSecrets: () => [
      { key: 'API_KEY', value: 'supersecret123' },
      { key: 'DEPLOY_TOKEN', value: '$(id)' },
    ],
    prepare: async (input) => ({
      normalized: input,
      requiresApproval: true,
      reviewCard: {
        commandPreview: preview,
        sideEffects: { value: ['배포'], provenance: 'estimated' },
        risk: { level: 'medium', reasons: ['배포 명령'] },
        details: [{ type: 'kv', title: '환경 변수', items: [{ key: 'API_KEY', value: 'supersecret123' }] }],
        summary: {
          headline: '배포 supersecret123',
          explanation: 'API_KEY=supersecret123 로 배포해요.',
          check: { status: 'unchecked', text: '키 supersecret123 확인' },
        },
      },
    }),
    execute: async () => ({ summary: { ok: true }, uiPayload: {} }),
  };

  const runtime = createAgentUiRuntimeServer([customExecutor]);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client(
    { name: 'test-gui', version: '1.0.0' },
    { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [RESOURCE_MIME_TYPE] } } } as never },
  );
  await Promise.all([runtime.server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const res = await client.callTool({ name: 'deploy_card', arguments: { target: 'prod' } });
    const card = (res._meta as {
      agentUiPayload: { pendingPlan: { reviewCard: { commandPreview: string; risk: { level: string } } } };
    }).agentUiPayload.pendingPlan.reviewCard;

    assert.ok(card.commandPreview.includes('DEPLOY_TOKEN=$(id)'), card.commandPreview);
    assert.ok(!card.commandPreview.includes('supersecret123'), card.commandPreview);
    assert.equal(card.risk.level, 'critical');
    // details 블록 안의 시크릿도 vault 기준으로 마스킹
    const details = (res._meta as {
      agentUiPayload: { pendingPlan: { reviewCard: { details: unknown[] } } };
    }).agentUiPayload.pendingPlan.reviewCard.details;
    assert.ok(!JSON.stringify(details).includes('supersecret123'), JSON.stringify(details));
    // 승인 화면 맨 앞에 오는 요약(제목 · 설명 · 서버 확인)도 같은 기준으로 가리고, 상태 값은 그대로 둔다
    const summary = (res._meta as {
      agentUiPayload: { pendingPlan: { reviewCard: { summary: { check: { status: string } } } } };
    }).agentUiPayload.pendingPlan.reviewCard.summary;
    assert.ok(!JSON.stringify(summary).includes('supersecret123'), JSON.stringify(summary));
    assert.equal(summary.check.status, 'unchecked');
  } finally {
    await client.close();
    await runtime.server.close();
  }
});

test('E2E Settings: enable/disable is refused (not silently reverted) when MCP_APP_COMPONENTS pins the list', async () => {
  const pair = await connectTestPair({
    extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [RESOURCE_MIME_TYPE] } },
  });
  const prev = process.env.MCP_APP_COMPONENTS;
  process.env.MCP_APP_COMPONENTS = 'command-reviewer';
  try {
    const res = await pair.client.callTool({
      name: 'manage_component_catalog',
      arguments: { action: 'disable', componentId: 'command-reviewer' },
    });
    assert.equal(res.isError, true);
    const text = (res.content as Array<{ text: string }>)[0]?.text ?? '';
    assert.ok(text.includes('MCP_APP_COMPONENTS'), text);
  } finally {
    if (prev === undefined) delete process.env.MCP_APP_COMPONENTS;
    else process.env.MCP_APP_COMPONENTS = prev;
    await pair.close();
  }
});

test('terminal hosts get the drawn card in structuredContent.terminalCard too; GUI hosts do not', async () => {
  for (const [label, caps, expectCard] of [
    ['cli', { elicitation: { form: {} } }, true],
    ['gui', { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } }, false],
  ] as const) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-card-home-'));
    const prevHome = process.env.MCP_APP_COMPONENTS_HOME;
    process.env.MCP_APP_COMPONENTS_HOME = home;
    const runtime = createAgentUiRuntimeServer([]);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'some-cli', version: '1' }, { capabilities: caps as never });
    await Promise.all([runtime.server.connect(st), client.connect(ct)]);
    try {
      const out = (await client.callTool({
        name: 'view',
        arguments: { title: '표', blocks: [{ type: 'table', columns: ['항목'], rows: [['가']] }] },
      })) as {
        structuredContent?: { terminalCard?: string };
      };
      if (expectCard) {
        assert.ok(out.structuredContent?.terminalCard?.includes('**[INFO] ○ 표**'), `${label}: ${JSON.stringify(out.structuredContent)}`);
      } else {
        assert.equal(out.structuredContent?.terminalCard, undefined, label);
      }
    } finally {
      await client.close();
      await runtime.server.close();
      fs.rmSync(home, { recursive: true, force: true });
      if (prevHome === undefined) delete process.env.MCP_APP_COMPONENTS_HOME;
      else process.env.MCP_APP_COMPONENTS_HOME = prevHome;
    }
  }
});
