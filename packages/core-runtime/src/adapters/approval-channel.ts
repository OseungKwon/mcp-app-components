import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import type { PendingPlanPayload } from '../protocol.js';
import type { HostCapabilities } from '../types.js';
import { tryRequestTerminalOverlay } from './overlay-ipc-client.js';
import { formatElicitationPrompt } from './terminal-card.js';

export type TerminalApprovalResolution =
  | { outcome: 'approve'; planId: string; planHash: string }
  | { outcome: 'cancel'; planId: string; reason?: string }
  | { outcome: 'pending' };

/**
 * GUI MCP Apps 미지원 호스트(CLI/터미널)에서 승인 결정을 시도한다.
 * 우선순위: 1) 단일 터미널 PTY 오버레이 IPC → 2) 호스트 네이티브 MCP Elicitation → 3) pending 유지(카드 폴백)
 */
export async function tryResolveApprovalInTerminal(params: {
  server: McpServer;
  capabilities: HostCapabilities;
  componentId: string;
  title: string;
  sessionId: string;
  pendingPlan: PendingPlanPayload;
}): Promise<TerminalApprovalResolution> {
  const { server, capabilities, componentId, title, sessionId, pendingPlan } = params;
  if (capabilities.supportsUi) {
    return { outcome: 'pending' };
  }

  // 1순위: 활성 PTY 오버레이 래퍼가 있으면 24-bit TrueColor TUI로 즉시 승인/취소
  const decision = await tryRequestTerminalOverlay({
    type: 'open_overlay',
    session: {
      componentId,
      title,
      sessionId,
      status: 'pending_approval',
      pendingPlan,
    },
  });
  if (decision?.action === 'approve') {
    return { outcome: 'approve', planId: decision.planId, planHash: decision.planHash };
  }
  if (decision?.action === 'cancel') {
    return { outcome: 'cancel', planId: decision.planId, reason: decision.reason };
  }
  if (decision?.action === 'close') {
    // 사용자가 Esc로 닫고 에이전트로 복귀 → pending 유지
    return { outcome: 'pending' };
  }

  // 2순위: 호스트가 MCP Elicitation을 지원하면 네이티브 승인 프롬프트 표시
  if (!capabilities.supportsElicitation) {
    return { outcome: 'pending' };
  }

  const promptMessage = formatElicitationPrompt({
    title,
    planId: pendingPlan.planId,
    planHash: pendingPlan.planHash,
    expiresAt: pendingPlan.expiresAt,
    reviewCard: pendingPlan.reviewCard,
  });

  // SDK 기본 요청 시간 제한(60초)을 그대로 쓰면, 사람이 소스를 읽는 사이 서버가 먼저 포기하고
  // 그 뒤에 누른 승인은 버려진다. 승인 계획이 유효한 동안(만료 시각까지) 기다린다.
  const timeout = Math.max(1_000, Date.parse(pendingPlan.expiresAt) - Date.now());

  try {
    // 입력 항목을 두지 않는다. 확인 체크 같은 항목은 호스트마다 그리는 방식(스페이스 토글 · 체크박스 · 드롭다운)이 달라
    // 사용법을 알 수 없다. 모든 호스트가 똑같이 주는 Accept · Decline · 취소만 쓴다: Accept = 승인, 나머지 = 실행 안 함.
    const elicitation = await server.server.elicitInput(
      {
        mode: 'form',
        message: promptMessage,
        requestedSchema: { type: 'object', properties: {} },
      },
      { timeout },
    );

    if (elicitation.action === 'accept') {
      return { outcome: 'approve', planId: pendingPlan.planId, planHash: pendingPlan.planHash };
    }
    return {
      outcome: 'cancel',
      planId: pendingPlan.planId,
      reason:
        elicitation.action === 'decline'
          ? '사용자가 터미널 승인 프롬프트를 거절했습니다.'
          : '사용자가 터미널 승인 프롬프트를 취소했습니다.',
    };
  } catch (err) {
    if (err instanceof McpError && err.code === ErrorCode.RequestTimeout) {
      // 승인 창이 열린 채 계획이 만료됐다. UI 없는 호스트에는 다른 승인 경로가 없으므로 대기로 두지 않고 끝낸다.
      return {
        outcome: 'cancel',
        planId: pendingPlan.planId,
        reason: '승인 창이 열린 채 승인 유효 시간이 지나 실행하지 않았습니다. 필요하면 다시 요청하세요.',
      };
    }
    // 호스트가 elicitation 호출을 거부하거나 오류가 나면 pending 유지 + 터미널 카드 폴백
    return { outcome: 'pending' };
  }
}
