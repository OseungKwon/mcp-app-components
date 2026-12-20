import {
  formatApprovalTerminalCard,
  renderTerminalCard,
  type FormatTextContext,
  type TerminalCardSection,
} from '@agent-ui/core-runtime';
import type { CurlSummary, CurlUiPayload } from './schema.js';

function formatBodyPreview(bodyRaw: string, isTruncated: boolean): string[] {
  let formatted = bodyRaw;
  try {
    const parsed = JSON.parse(bodyRaw);
    formatted = JSON.stringify(parsed, null, 2);
  } catch {
    // JSON이 아니면 원문 그대로 표시
  }
  const allLines = formatted.split('\n');
  const preview = allLines.slice(0, 30);
  if (allLines.length > 30 || isTruncated) {
    preview.push(`… (응답 프리뷰가 30줄로 제한되었습니다. 총 ${allLines.length}줄)`);
  }
  return preview;
}

export function formatCurlTextSummary(
  ctx: FormatTextContext<CurlSummary, CurlUiPayload>,
  mode: 'llm-compact' | 'cli-pretty',
): string {
  if (ctx.pendingPlan) {
    const { planId, planHash, expiresAt, reviewCard } = ctx.pendingPlan;
    if (mode === 'llm-compact') {
      return `[승인 대기] ${reviewCard.risk.level.toUpperCase()} — ${reviewCard.risk.reasons.join('; ')} (planId: ${planId})`;
    }
    return formatApprovalTerminalCard({
      title: 'cURL Viewer',
      planId,
      planHash,
      expiresAt,
      reviewCard,
    });
  }

  const s = ctx.summary;
  if (!s) return '요청 결과가 없습니다.';

  if (mode === 'llm-compact') {
    return `${s.method} ${s.origin}${s.path} -> ${s.status} ${s.statusText} (${s.durationMs}ms, ${s.sizeBytes}B${s.isTruncated ? ', truncated' : ''}${s.maskedFieldCount > 0 ? `, ${s.maskedFieldCount} secret(s) masked` : ''})`;
  }

  const sections: TerminalCardSection[] = [];

  const warnings = ctx.uiPayload?.warnings ?? [];
  if (warnings.length > 0) {
    sections.push({
      title: '파싱·보안 경고',
      lines: warnings.map((w) => `• ${w}`),
    });
  }

  const reqHeaders = ctx.uiPayload?.request.headers ?? [];
  if (reqHeaders.length > 0) {
    sections.push({
      title: '요청 헤더',
      lines: reqHeaders.slice(0, 12).map((h) => `${h.key}: ${h.masked ? '••••••••' : h.value}`),
    });
  }

  const bodyRaw = ctx.uiPayload?.response.bodyRaw ?? '';
  if (bodyRaw) {
    sections.push({
      title: '응답 본문',
      lines: formatBodyPreview(bodyRaw, s.isTruncated),
    });
  }

  return renderTerminalCard({
    header: `[${s.status} ${s.statusText}] cURL Viewer · ${s.method} ${s.origin}${s.path}`,
    meta: [
      { label: '응답 시간', value: `${s.durationMs}ms` },
      { label: '응답 크기', value: `${s.sizeBytes}B${s.isTruncated ? ' (truncated)' : ''}` },
      ...(s.maskedFieldCount > 0
        ? [{ label: '보안 마스킹', value: `${s.maskedFieldCount}개 시크릿 마스킹됨` }]
        : []),
      { label: '세션 ID', value: ctx.sessionId },
    ],
    sections,
  });
}
