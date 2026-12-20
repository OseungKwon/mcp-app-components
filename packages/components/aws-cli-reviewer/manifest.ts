import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatApprovalTerminalCard,
  renderTerminalCard,
  type ComponentDefinition,
} from '@agent-ui/core-runtime';
import { z } from 'zod';
import {
  buildAwsReviewCard,
  formatAwsCommandPreview,
  MockAwsAdapter,
  validateAwsAction,
  type AwsActionRequest,
  type AwsAdapter,
} from './adapter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const awsReviewInputSchema = z.object({
  service: z.enum(['ec2', 's3', 'rds', 'iam']).optional(),
  operation: z.string().min(1).optional(),
  resourceId: z.string().min(1).optional(),
  region: z.string().default('ap-northeast-2'),
  params: z.record(z.string(), z.unknown()).default({}),
  sessionId: z.string().optional(),
});

type AwsInput = z.infer<typeof awsReviewInputSchema>;
interface AwsSummary {
  service: string;
  operation: string;
  resourceId: string;
  region: string;
  executed: boolean;
  requestId?: string;
  note: string;
}

interface AwsUiPayload {
  service: string;
  operation: string;
  resourceId: string;
  region: string;
  command: string;
  executedAt?: string;
  output?: string;
}

export function createAwsCliReviewerComponent(
  adapter: AwsAdapter = new MockAwsAdapter(),
): ComponentDefinition<AwsInput, AwsActionRequest, AwsSummary, AwsUiPayload> {
  return {
    id: 'aws-cli-reviewer',
    title: 'AWS CLI Reviewer',
    description:
      'AWS 리소스 수정/삭제 명령 실행 전 원문 명령, 사이드이펙트, 롤백 명령, 비용, 신뢰도 배지를 카드로 표시하고 사용자 명시적 승인/취소를 받습니다.',
    inputSchema: awsReviewInputSchema,
    uiEntryPath: path.join(__dirname, '..', 'dist', 'index.html'),
    entrypoints: [
      { type: 'aux_pane', title: 'AWS CLI Reviewer' },
    ],
    emptyLaunchHint: 'AWS CLI Reviewer가 열렸습니다. 에이전트가 AWS 변경 작업을 제안하면 여기에 승인 카드가 표시됩니다.',
    isEmptyInput: (input) => !input.service && !input.operation && !input.resourceId,
    prepare: async (input) => {
      if (!input.service || !input.operation || !input.resourceId) {
        throw new Error('service, operation, resourceId는 필수입니다.');
      }
      const req: AwsActionRequest = {
        service: input.service,
        operation: input.operation,
        resourceId: input.resourceId,
        region: input.region,
        params: input.params,
      };
      validateAwsAction(req);
      const dryRun = await adapter.dryRun(req);
      return {
        normalized: req,
        requiresApproval: true,
        reviewCard: buildAwsReviewCard(req, dryRun),
      };
    },
    execute: async (normalized) => {
      validateAwsAction(normalized);
      const res = await adapter.execute(normalized);
      return {
        summary: {
          service: normalized.service,
          operation: normalized.operation,
          resourceId: normalized.resourceId,
          region: normalized.region,
          executed: res.executed,
          requestId: res.requestId,
          note: res.executed ? '승인 게이트 통과 및 실행 완료' : '실행되지 않음',
        },
        uiPayload: {
          service: normalized.service,
          operation: normalized.operation,
          resourceId: normalized.resourceId,
          region: normalized.region,
          command: formatAwsCommandPreview(normalized),
          executedAt: new Date().toISOString(),
          output: res.output,
        },
      };
    },
    formatTextSummary: (ctx, mode) => {
      if (ctx.pendingPlan) {
        const { planId, planHash, expiresAt, reviewCard } = ctx.pendingPlan;
        if (mode === 'llm-compact') {
          return `[AWS 승인 대기] ${reviewCard.risk.level.toUpperCase()} — ${reviewCard.commandPreview} (planId: ${planId})`;
        }
        return formatApprovalTerminalCard({
          title: 'AWS CLI Reviewer',
          planId,
          planHash,
          expiresAt,
          reviewCard,
        });
      }
      const s = ctx.summary;
      if (!s) return '대기 중';
      if (mode === 'llm-compact') {
        return `[AWS 실행 완료] ${s.service}:${s.operation} (${s.resourceId}) — ${s.note}`;
      }
      return renderTerminalCard({
        header: `[${s.executed ? 'EXECUTED' : 'SKIPPED'}] AWS CLI Reviewer · ${s.service}:${s.operation}`,
        meta: [
          { label: '대상 리소스', value: s.resourceId },
          { label: '리전', value: s.region },
          ...(s.requestId ? [{ label: '요청 ID', value: s.requestId }] : []),
          { label: '세션 ID', value: ctx.sessionId },
        ],
        sections: [
          ...(ctx.uiPayload?.command
            ? [{ title: '실행 명령', lines: [`$ ${ctx.uiPayload.command}`] }]
            : []),
          {
            title: '실행 결과',
            lines: [
              `• ${s.note}`,
              ...(ctx.uiPayload?.output ? [ctx.uiPayload.output] : []),
            ],
          },
        ],
      });
    },
  };
}

export default createAwsCliReviewerComponent();
