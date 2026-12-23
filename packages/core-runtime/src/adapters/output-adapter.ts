import type {
  AnyComponentDefinition,
  ApprovalReviewCard,
  HostCapabilities,
  RecordedUiAction,
} from '../types.js';
import { getLocale, pick } from '../i18n.js';
import { formatApprovalTerminalCard, renderUiDocumentCard } from './terminal-card.js';

export interface AdaptOutputParams {
  component: AnyComponentDefinition;
  sessionId: string;
  capabilities: HostCapabilities;
  resourceUri: string;
  summary?: unknown;
  uiPayload?: unknown;
  lastAction?: RecordedUiAction;
  pendingPlan?: {
    planId: string;
    planHash: string;
    expiresAt: string;
    reviewCard: ApprovalReviewCard;
  };
}

/**
 * 호스트 Capability에 따라 데이터 채널을 엄격히 분리한다.
 * - content: llm-compact (UI 지원 시) 또는 cli-pretty 유니코드 터미널 카드 폴백
 * - structuredContent: 모델 + UI 공통 압축 요약 메타데이터만 전달
 * - _meta: 대용량 UI 전용 원본 데이터 (모델 비노출)
 */
export function adaptToolOutput(params: AdaptOutputParams) {
  const mode = params.capabilities.supportsUi ? 'llm-compact' : 'cli-pretty';
  const formatCtx = {
    sessionId: params.sessionId,
    summary: params.summary,
    uiPayload: params.uiPayload,
    pendingPlan: params.pendingPlan,
  };

  let text: string;
  if (params.component.formatTextSummary) {
    text = params.component.formatTextSummary(formatCtx, mode);
  } else if (params.pendingPlan) {
    text =
      mode === 'llm-compact'
        ? `[${pick('Approval pending', '승인 대기')}] ${params.pendingPlan.reviewCard.risk.level.toUpperCase()} — ${params.component.title} (planId: ${params.pendingPlan.planId})`
        : formatApprovalTerminalCard({
            title: params.component.title,
            planId: params.pendingPlan.planId,
            planHash: params.pendingPlan.planHash,
            expiresAt: params.pendingPlan.expiresAt,
            reviewCard: params.pendingPlan.reviewCard,
          });
  } else {
    const uiDoc = params.component.toUiDocument?.(formatCtx) ?? null;
    if (uiDoc) {
      text =
        mode === 'llm-compact'
          ? `[${(uiDoc.status ?? 'info').toUpperCase()}] ${uiDoc.title}${uiDoc.subtitle ? ` (${uiDoc.subtitle})` : ''} · ${pick(`Rendered ${uiDoc.blocks.length} blocks`, `${uiDoc.blocks.length}개 블록 렌더링 완료`)}`
          : renderUiDocumentCard(uiDoc, params.sessionId);
    } else {
      text = `[${params.component.title}] ${pick('Rendered', '렌더링 완료')} (sessionId: ${params.sessionId})`;
    }
  }

  if (!params.capabilities.supportsUi && params.pendingPlan) {
    text += pick(
      `\n\n> Approve and run immediately in the terminal TUI overlay (\`agent-ui-overlay\`) or an Elicitation-capable host.`,
      `\n\n> 터미널 TUI 오버레이(\`agent-ui-overlay\`) 또는 Elicitation 지원 호스트에서 즉시 승인·실행할 수 있습니다.`,
    );
  }

  const structuredContent: Record<string, unknown> = {
    componentId: params.component.id,
    sessionId: params.sessionId,
    ...(params.summary && typeof params.summary === 'object' ? (params.summary as Record<string, unknown>) : {}),
    ...(params.lastAction ? { lastAction: params.lastAction } : {}),
    ...(params.pendingPlan
      ? {
          status: 'pending_approval',
          planId: params.pendingPlan.planId,
          riskLevel: params.pendingPlan.reviewCard.risk.level,
          expiresAt: params.pendingPlan.expiresAt,
        }
      : {}),
  };

  const _meta: Record<string, unknown> = {
    ui: {
      resourceUri: params.resourceUri,
    },
    agentUiPayload: {
      componentId: params.component.id,
      sessionId: params.sessionId,
      locale: getLocale(),
      summary: params.summary,
      uiPayload: params.uiPayload,
      pendingPlan: params.pendingPlan,
      ...(params.lastAction ? { lastAction: params.lastAction } : {}),
    },
  };

  return {
    content: [{ type: 'text' as const, text }],
    structuredContent,
    _meta,
  };
}
