import {
  runCommand,
  type ComponentExecutionResult,
  type ExecutionContext,
  type PreparedAction,
  type SecretVaultHandle,
} from '@agent-ui/core-runtime';
import { analyzeCommand, maskSecretsInText } from './analyzer.js';
import type {
  CommandReviewerInput,
  CommandSummary,
  CommandUiPayload,
  NormalizedCommandAction,
} from './schema.js';

const MAX_OUTPUT_CHARS = 16_000;

export async function prepareCommandAction(
  input: CommandReviewerInput,
): Promise<PreparedAction<NormalizedCommandAction>> {
  const command = input.command?.trim();
  if (!command) {
    throw new Error('실행할 명령어(command)를 입력해 주세요.');
  }

  const cwd = input.cwd?.trim() || process.cwd();
  const analysis = analyzeCommand(command);
  const title = input.title?.trim() || `${analysis.category.toUpperCase()} 명령 실행 검토`;
  const rollbackCommand = input.rollbackCommand?.trim() || analysis.inferredRollback;
  const rollbackProvenance = input.rollbackCommand?.trim()
    ? 'derived'
    : analysis.inferredRollback
      ? 'estimated'
      : 'unavailable';
  const affectedResources = input.affectedResources ?? [];

  const normalized: NormalizedCommandAction = {
    command,
    maskedCommand: analysis.maskedCommand,
    cwd,
    title,
    reason: input.reason?.trim() || undefined,
    diff: input.diff,
    rollbackCommand,
    rollbackProvenance,
    affectedResources,
    timeoutMs: input.timeoutMs ?? 30_000,
    dryRun: input.dryRun ?? false,
    analysis,
  };

  const sideEffects = [...analysis.sideEffects];
  if (affectedResources.length > 0) {
    sideEffects.push(`영향 대상: ${affectedResources.join(', ')}`);
  }
  if (normalized.dryRun) {
    sideEffects.unshift('Dry-run 모드: 승인해도 실제 셸은 실행되지 않고 시뮬레이션만 수행됩니다.');
  }

  return {
    normalized,
    requiresApproval: true,
    reviewCard: {
      commandPreview: analysis.maskedCommand,
      risk: {
        level: analysis.riskLevel,
        reasons: analysis.reasons,
      },
      sideEffects: {
        value: sideEffects,
        provenance: input.affectedResources?.length ? 'derived' : 'estimated',
        sourceLabel: input.affectedResources?.length ? '정적 분석 + 에이전트 컨텍스트' : '정적 명령 분석',
      },
      ...(input.diff
        ? {
            diff: {
              value: input.diff,
              provenance: 'derived' as const,
              sourceLabel: '에이전트 제공 diff',
            },
          }
        : {}),
      rollback: {
        value: rollbackCommand,
        provenance: rollbackProvenance,
        sourceLabel: rollbackCommand
          ? rollbackProvenance === 'derived'
            ? '에이전트 제안'
            : '패턴 추론'
          : '자동 추론 불가',
      },
    },
  };
}

export async function executeCommandAction(
  normalized: NormalizedCommandAction,
  ctx: ExecutionContext,
): Promise<ComponentExecutionResult<CommandSummary, CommandUiPayload>> {
  const startedAt = Date.now();
  const executedAt = new Date().toISOString();

  if (normalized.dryRun) {
    const stdout = `[dry-run] cwd=${normalized.cwd}\n[dry-run] $ ${normalized.maskedCommand}\n[dry-run] 승인 검증 통과 (실제 셸 미실행)`;
    return buildResult(normalized, {
      executedAt,
      exitCode: 0,
      durationMs: Date.now() - startedAt,
      timedOut: false,
      stdout,
      stderr: '',
      truncated: false,
    });
  }

  const res = await runCommand(normalized.command, {
    cwd: normalized.cwd,
    timeoutMs: normalized.timeoutMs,
    maxOutputChars: MAX_OUTPUT_CHARS,
  });

  return buildResult(normalized, {
    executedAt,
    // 시그널로 끝났거나 셸을 띄우지 못하면 기존 동작대로 1로 보고
    exitCode: res.spawnError ? 1 : (res.exitCode ?? 1),
    durationMs: res.durationMs,
    timedOut: res.timedOut,
    stdout: maskAndVault(res.stdout, ctx.vault),
    stderr: maskAndVault(res.spawnError ?? res.stderr, ctx.vault),
    truncated: res.truncated,
  });
}

function maskAndVault(text: string, vault: SecretVaultHandle): string {
  return maskSecretsInText(vault.maskText(text)).masked;
}

export function redactCommandPayload(
  payload: CommandUiPayload,
  vault: SecretVaultHandle,
): CommandUiPayload {
  return {
    ...payload,
    command: maskAndVault(payload.command, vault),
    rollbackCommand: payload.rollbackCommand ? maskAndVault(payload.rollbackCommand, vault) : null,
    stdout: maskAndVault(payload.stdout, vault),
    stderr: maskAndVault(payload.stderr, vault),
  };
}

function buildResult(
  normalized: NormalizedCommandAction,
  exec: {
    executedAt: string;
    exitCode: number | null;
    durationMs: number;
    timedOut: boolean;
    stdout: string;
    stderr: string;
    truncated: boolean;
  },
): ComponentExecutionResult<CommandSummary, CommandUiPayload> {
  const note = normalized.dryRun
    ? 'Dry-run 모드로 승인 검증을 완료했습니다.'
    : exec.timedOut
      ? `제한 시간(${normalized.timeoutMs}ms) 초과로 명령이 종료되었습니다.`
      : exec.exitCode === 0
        ? `명령이 성공적으로 완료되었습니다 (exit 0, ${exec.durationMs}ms).`
        : `명령이 오류 코드 ${exec.exitCode}로 종료되었습니다 (${exec.durationMs}ms).`;

  return {
    summary: {
      title: normalized.title,
      category: normalized.analysis.category,
      riskLevel: normalized.analysis.riskLevel,
      command: normalized.maskedCommand,
      cwd: normalized.cwd,
      executed: true,
      dryRun: normalized.dryRun,
      exitCode: exec.exitCode,
      durationMs: exec.durationMs,
      timedOut: exec.timedOut,
      note,
    },
    uiPayload: {
      title: normalized.title,
      category: normalized.analysis.category,
      riskLevel: normalized.analysis.riskLevel,
      command: normalized.maskedCommand,
      cwd: normalized.cwd,
      reason: normalized.reason,
      diff: normalized.diff,
      rollbackCommand: normalized.rollbackCommand,
      affectedResources: normalized.affectedResources,
      dryRun: normalized.dryRun,
      executed: true,
      executedAt: exec.executedAt,
      exitCode: exec.exitCode,
      durationMs: exec.durationMs,
      timedOut: exec.timedOut,
      stdout: exec.stdout,
      stderr: exec.stderr,
      truncated: exec.truncated,
      reasons: normalized.analysis.reasons,
      sideEffects: normalized.analysis.sideEffects,
    },
  };
}
