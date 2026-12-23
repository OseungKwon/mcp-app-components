import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatApprovalTerminalCard,
  pick,
  renderUiDocumentCard,
  type ComponentDefinition,
  type FormatTextContext,
  type UiDocument,
} from '@agent-ui/core-runtime';
import { extractSecretsFromCommand } from './analyzer.js';
import {
  executeCommandAction,
  prepareCommandAction,
  redactCommandPayload,
} from './executor.js';
import {
  commandReviewerInputSchema,
  type CommandReviewerInput,
  type CommandSummary,
  type CommandUiPayload,
  type NormalizedCommandAction,
} from './schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function riskToTone(level: string): 'red' | 'amber' | 'green' | 'gray' {
  if (level === 'critical' || level === 'high') return 'red';
  if (level === 'medium') return 'amber';
  if (level === 'low') return 'green';
  return 'gray';
}

export function commandToUiDocument(
  ctx: FormatTextContext<CommandSummary, CommandUiPayload>,
): UiDocument | null {
  if (ctx.pendingPlan) {
    const rc = ctx.pendingPlan.reviewCard;
    const blocks: UiDocument['blocks'] = [
      {
        type: 'code',
        title: pick('Command to execute', '실행 예정 명령어'),
        language: 'bash',
        content: rc.commandPreview,
      },
      {
        type: 'kv',
        title: pick('Risk analysis & side effects', '위험도 분석 및 사이드이펙트'),
        items: [
          ...rc.risk.reasons.map((r, idx) => ({
            key: idx === 0 ? pick('Risk reason', '위험 사유') : pick(`Reason ${idx + 1}`, `사유 ${idx + 1}`),
            value: r,
            tone: 'warn' as const,
          })),
          ...rc.sideEffects.value.map((s, idx) => ({
            key: idx === 0 ? pick('Side effects', '사이드이펙트') : pick(`Impact ${idx + 1}`, `영향 ${idx + 1}`),
            value: s,
          })),
        ],
      },
    ];

    if (rc.diff?.value) {
      blocks.push({
        type: 'diff',
        title: pick('Diff preview', '예상 변경 Diff'),
        lines: rc.diff.value.split('\n'),
      });
    }

    if (rc.rollback?.value) {
      blocks.push({
        type: 'code',
        title: pick('Rollback command', '롤백 명령어'),
        language: 'bash',
        content: rc.rollback.value,
      });
    }

    return {
      title: `Command Reviewer · ${pick('Approval pending', '승인 대기')}`,
      subtitle: `plan=${ctx.pendingPlan.planId} · hash=${ctx.pendingPlan.planHash.slice(0, 19)}…`,
      status: rc.risk.level === 'critical' || rc.risk.level === 'high' ? 'error' : 'warn',
      tags: [
        { label: rc.risk.level.toUpperCase(), tone: riskToTone(rc.risk.level) },
        { label: 'APPROVAL REQUIRED', tone: 'amber' },
      ],
      blocks,
    };
  }

  const p = ctx.uiPayload;
  if (!p) return null;

  const isOk = p.exitCode === 0 && !p.timedOut;
  const blocks: UiDocument['blocks'] = [
    {
      type: 'kv',
      title: pick('Execution summary', '실행 요약'),
      items: [
        { key: pick('Command', '명령어'), value: p.command },
        { key: pick('Working directory', '작업 디렉토리'), value: p.cwd },
        {
          key: pick('Result', '결과'),
          value: p.dryRun
            ? pick('Dry-run complete', 'Dry-run 완료')
            : p.timedOut
              ? 'Timeout'
              : `Exit ${p.exitCode ?? '-'} · ${p.durationMs}ms`,
          tone: isOk ? 'ok' : 'error',
        },
        ...(p.reason ? [{ key: pick('Reason', '실행 의도'), value: p.reason }] : []),
        ...(p.rollbackCommand ? [{ key: pick('Rollback command', '롤백 명령'), value: p.rollbackCommand }] : []),
      ],
    },
  ];

  if (p.affectedResources.length > 0) {
    blocks.push({
      type: 'kv',
      title: pick('Affected resources', '영향 대상'),
      items: p.affectedResources.map((res, idx) => ({
        key: pick(`Resource ${idx + 1}`, `대상 ${idx + 1}`),
        value: res,
      })),
    });
  }

  if (p.diff) {
    blocks.push({
      type: 'diff',
      title: pick('Diff', '변경 Diff'),
      lines: p.diff.split('\n'),
    });
  }

  if (p.stdout.trim()) {
    blocks.push({
      type: 'code',
      title: 'stdout',
      language: 'text',
      content: p.stdout,
    });
  }

  if (p.stderr.trim()) {
    blocks.push({
      type: 'code',
      title: 'stderr',
      language: 'text',
      content: p.stderr,
    });
  }

  return {
    title: `Command Reviewer · ${p.title}`,
    subtitle: `${p.category} · ${p.cwd}`,
    status: isOk ? 'ok' : 'error',
    tags: [
      { label: p.category.toUpperCase(), tone: 'gray' },
      { label: p.riskLevel.toUpperCase(), tone: riskToTone(p.riskLevel) },
      { label: p.dryRun ? 'DRY RUN' : isOk ? 'EXIT 0' : `EXIT ${p.exitCode ?? 1}`, tone: isOk ? 'green' : 'red' },
    ],
    blocks,
  };
}

const commandReviewerComponent: ComponentDefinition<
  CommandReviewerInput,
  NormalizedCommandAction,
  CommandSummary,
  CommandUiPayload
> = {
  id: 'command-reviewer',
  toolName: 'command_review',
  title: 'Command Review',
  description:
    'git, kubectl, docker, terraform, aws, rm 등 모든 셸/CLI 명령 실행 전 위험도·사이드이펙트·변경 diff·롤백 명령을 검토하고 사용자 명시적 승인을 거쳐 1회 실행합니다.',
  inputSchema: commandReviewerInputSchema,
  uiEntryPath: path.join(__dirname, '..', 'dist', 'index.html'),
  emptyLaunchHint:
    'Command Reviewer가 열렸습니다. 검토할 CLI 명령어를 입력하거나 에이전트에게 위험한 명령 실행 전 검토를 요청하세요.',
  isEmptyInput: (input) => !input.command,
  csp: {
    connectDomains: [],
    resourceDomains: [],
  },
  extractSecrets: (normalized) => extractSecretsFromCommand(normalized.command),
  redactOutput: redactCommandPayload,
  prepare: prepareCommandAction,
  execute: executeCommandAction,
  toUiDocument: commandToUiDocument,
  formatTextSummary: (ctx, mode) => {
    if (mode === 'llm-compact') {
      if (ctx.pendingPlan) {
        return pick(
          `[Approval pending] ${ctx.pendingPlan.reviewCard.risk.level.toUpperCase()} — Command Review (planId: ${ctx.pendingPlan.planId}). Waiting for approval in the UI card.`,
          `[승인 대기] ${ctx.pendingPlan.reviewCard.risk.level.toUpperCase()} — Command Review (planId: ${ctx.pendingPlan.planId}). UI 카드에서 사용자 승인을 기다리는 중입니다.`,
        );
      }
      if (ctx.uiPayload) {
        const status = ctx.uiPayload.dryRun
          ? pick('Dry-run complete', 'Dry-run 완료')
          : `Exit ${ctx.uiPayload.exitCode ?? '-'} · ${ctx.uiPayload.durationMs}ms`;
        return `[Command Review] ${ctx.uiPayload.title} — ${status}`;
      }
      return pick('Command Reviewer ready', 'Command Reviewer 준비됨');
    }
    if (ctx.pendingPlan) {
      return formatApprovalTerminalCard({
        title: 'Command Reviewer',
        planId: ctx.pendingPlan.planId,
        planHash: ctx.pendingPlan.planHash,
        expiresAt: ctx.pendingPlan.expiresAt,
        reviewCard: ctx.pendingPlan.reviewCard,
      });
    }
    const doc = commandToUiDocument(ctx);
    return doc ? renderUiDocumentCard(doc) : pick('Command Reviewer ready', 'Command Reviewer 준비됨');
  },
};

export default commandReviewerComponent;
