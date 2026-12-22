import { z } from 'zod';

export type CommandCategory =
  | 'git'
  | 'kubernetes'
  | 'docker'
  | 'terraform'
  | 'cloud'
  | 'database'
  | 'filesystem'
  | 'package'
  | 'shell';

export type CommandRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export const commandReviewerInputSchema = z.object({
  command: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('실행 전 검토할 셸/CLI 명령어 원문 (예: kubectl rollout restart ..., git push --force ...)'),
  cwd: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('명령어를 실행할 작업 디렉토리 (생략 시 현재 작업 디렉토리)'),
  title: z
    .string()
    .trim()
    .max(120)
    .optional()
    .describe('이번 작업 제목. 모든 호스트의 승인 화면 맨 앞에 컴포넌트 이름 대신 보이므로 무엇을 하는지 한 문장으로 (예: 프로덕션 API 롤링 재시작)'),
  reason: z
    .string()
    .trim()
    .max(400)
    .optional()
    .describe('실행하려는 배경 및 의도. 첫 문장이 승인 화면 첫 줄에 제목과 함께 보이므로 무엇이 바뀌는지를 먼저 쓴다'),
  diff: z
    .string()
    .optional()
    .describe('실행으로 예상되는 변경사항 diff (unified diff, terraform plan 등)'),
  rollbackCommand: z
    .string()
    .trim()
    .optional()
    .describe('문제 발생 시 되돌릴 롤백 명령어 (미제공 시 알려진 패턴을 자동 추론)'),
  affectedResources: z
    .array(z.string().trim().min(1))
    .max(20)
    .optional()
    .describe('영향받는 리소스·환경·파일 목록'),
  timeoutMs: z
    .number()
    .int()
    .min(1_000)
    .max(120_000)
    .default(30_000)
    .describe('명령 실행 제한 시간 (ms, 기본 30000)'),
  dryRun: z
    .boolean()
    .default(false)
    .describe('true면 승인 후 실제 셸을 실행하지 않고 시뮬레이션 결과만 반환'),
  sessionId: z.string().optional(),
});

export type CommandReviewerInput = z.infer<typeof commandReviewerInputSchema>;

export interface CommandAnalysis {
  category: CommandCategory;
  riskLevel: CommandRiskLevel;
  reasons: string[];
  sideEffects: string[];
  inferredRollback: string | null;
  hasShellOperators: boolean;
  hasSecrets: boolean;
  maskedCommand: string;
}

export interface NormalizedCommandAction {
  command: string;
  maskedCommand: string;
  cwd: string;
  title: string;
  reason?: string;
  diff?: string;
  rollbackCommand: string | null;
  rollbackProvenance: 'derived' | 'estimated' | 'unavailable';
  affectedResources: string[];
  timeoutMs: number;
  dryRun: boolean;
  analysis: CommandAnalysis;
}

export interface CommandSummary {
  title: string;
  category: CommandCategory;
  riskLevel: CommandRiskLevel;
  command: string;
  cwd: string;
  executed: boolean;
  dryRun: boolean;
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  note: string;
}

export interface CommandUiPayload {
  title: string;
  category: CommandCategory;
  riskLevel: CommandRiskLevel;
  command: string;
  cwd: string;
  reason?: string;
  diff?: string;
  rollbackCommand: string | null;
  affectedResources: string[];
  dryRun: boolean;
  executed: boolean;
  executedAt?: string;
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  truncated: boolean;
  reasons: string[];
  sideEffects: string[];
}
