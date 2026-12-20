import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ComponentDefinition, UiBlock, UiTone } from '@agent-ui/core-runtime';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const riskLevelSchema = z.enum(['low', 'medium', 'high', 'critical']);

const fileChangeSchema = z.object({
  path: z.string().describe('변경된 파일 경로'),
  risk: riskLevelSchema.describe('파일별 위험도 (low | medium | high | critical)'),
  reason: z.string().optional().describe('위험도 판단 근거 또는 변경 요약'),
  additions: z.number().int().nonnegative().optional().describe('추가된 줄 수'),
  deletions: z.number().int().nonnegative().optional().describe('삭제된 줄 수'),
  diff: z.string().optional().describe('파일의 unified diff 내용'),
});

const inputSchema = z.object({
  title: z.string().optional().describe('PR 제목'),
  author: z.string().optional().describe('PR 작성자'),
  prNumber: z.union([z.number().int().positive(), z.string()]).optional().describe('PR 번호 (예: 42 또는 #42)'),
  repository: z.string().optional().describe('저장소 이름 (예: owner/repo)'),
  branch: z.string().optional().describe('브랜치 정보 (예: feat/auth -> main)'),
  summary: z.string().optional().describe('PR 변경 사항 요약'),
  files: z.array(fileChangeSchema).optional().describe('변경 파일 목록 및 파일별 위험도'),
  sessionId: z.string().optional(),
});

type Input = z.infer<typeof inputSchema>;
type UiPayload = Input;
interface Summary {
  title: string;
  mode: string;
}

const RISK_LABEL: Record<z.infer<typeof riskLevelSchema>, string> = {
  low: 'LOW',
  medium: 'MEDIUM',
  high: 'HIGH',
  critical: 'CRITICAL',
};

function computeOverallTone(files: NonNullable<Input['files']>): UiTone {
  if (files.some((f) => f.risk === 'critical' || f.risk === 'high')) return 'error';
  if (files.some((f) => f.risk === 'medium')) return 'warn';
  if (files.length > 0) return 'ok';
  return 'info';
}

const component: ComponentDefinition<Input, Input, Summary, UiPayload> = {
  id: 'pr-reviewer',
  title: 'PR Reviewer',
  description:
    'PR 제목, 작성자, 변경 파일별 위험도 배지를 표시하고 리뷰 결정(Approve / Request Changes / Comment)과 코멘트를 에이전트에 전달하는 커스텀 UI 컴포넌트입니다.',
  inputSchema,
  uiEntryPath: path.join(__dirname, '..', 'dist', 'index.html'),
  entrypoints: [{ type: 'aux_pane', title: 'PR Reviewer' }],
  emptyLaunchHint: 'PR Reviewer가 열렸습니다. 에이전트가 PR 정보를 전달하면 여기에 표시됩니다.',
  isEmptyInput: (input) => !input.title && !input.author && (!input.files || input.files.length === 0),
  toUiDocument: (ctx) => {
    const payload = ctx.uiPayload;
    if (!payload) return null;
    const files = payload.files ?? [];
    const prLabel = payload.prNumber ? `#${String(payload.prNumber).replace(/^#/, '')} ` : '';
    const highRiskCount = files.filter((f) => f.risk === 'high' || f.risk === 'critical').length;

    const kvItems = [
      { key: '작성자', value: payload.author || '-' },
      ...(payload.repository ? [{ key: '저장소', value: payload.repository }] : []),
      ...(payload.branch ? [{ key: '브랜치', value: payload.branch }] : []),
      { key: '변경 파일', value: `${files.length}개` },
      {
        key: '고위험 파일',
        value: `${highRiskCount}개`,
        tone: (highRiskCount > 0 ? 'error' : 'ok') as UiTone,
      },
    ];

    const blocks: UiBlock[] = [
      {
        type: 'kv',
        title: 'PR 정보',
        items: kvItems,
      },
    ];

    if (payload.summary) {
      blocks.push({
        type: 'callout',
        tone: 'info',
        title: '변경 요약',
        body: payload.summary,
      });
    }

    blocks.push({
      type: 'table',
      title: '변경 파일별 위험도',
      columns: ['파일', '위험도', '변경량', '사유'],
      rows: files.map((file) => {
        const diffStat =
          file.additions !== undefined || file.deletions !== undefined
            ? `+${file.additions ?? 0} / -${file.deletions ?? 0}`
            : '-';
        return [file.path, RISK_LABEL[file.risk], diffStat, file.reason ?? ''];
      }),
    });

    for (const file of files) {
      if (file.diff && file.diff.trim().length > 0) {
        blocks.push({
          type: 'diff',
          title: `Diff · ${file.path}`,
          lines: file.diff.split('\n').slice(0, 60),
        });
      }
    }

    blocks.push({
      type: 'form',
      title: '리뷰 제출',
      actionId: 'submit_review',
      submitLabel: '리뷰 전달',
      fields: [
        {
          name: 'decision',
          label: '리뷰 결정',
          kind: 'select',
          options: ['approve', 'request_changes', 'comment'],
          defaultValue: 'comment',
          required: true,
        },
        {
          name: 'comment',
          label: '리뷰 코멘트',
          kind: 'textarea',
          placeholder: '리뷰 의견을 입력하세요',
        },
      ],
    });

    return {
      title: `${prLabel}${payload.title || 'PR Reviewer'}`,
      subtitle: payload.author ? `by ${payload.author}` : undefined,
      status: computeOverallTone(files),
      blocks,
    };
  },
};

export default component;
