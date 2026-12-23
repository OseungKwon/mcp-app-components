import React, { useEffect, useState } from 'react';
import {
  AlertBanner,
  ApprovalBar,
  DiffView,
  uiPick,
  useAgentUiBridge,
  type UiLocale,
} from '@agent-ui/ui-kit';
import type { CommandRiskLevel, CommandSummary, CommandUiPayload } from '../schema.js';

type OutputTab = 'stdout' | 'stderr' | 'details';

function riskBadgeClass(level: CommandRiskLevel): string {
  if (level === 'critical' || level === 'high') return 'ui-badge ui-badge-destructive';
  if (level === 'medium') return 'ui-badge ui-badge-warning';
  return 'ui-badge ui-badge-success';
}

function CopyTextButton({
  text,
  label,
  locale = 'en',
}: {
  text: string;
  label?: string;
  locale?: UiLocale;
}) {
  const [copied, setCopied] = useState(false);
  const textLabel = label ?? uiPick(locale, 'Copy', '복사');

  return (
    <button
      type="button"
      className="ui-btn ui-btn-sm"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
    >
      {copied ? uiPick(locale, 'Copied', '복사됨') : textLabel}
    </button>
  );
}

function buildExecutionSyncText(result: CommandUiPayload, locale: UiLocale): string {
  const lines = [
    `[${uiPick(locale, 'Command Reviewer result', 'Command Reviewer 실행 결과')}] ${result.title}`,
    `- ${uiPick(locale, 'Command', '명령어')}: ${result.command}`,
    `- ${uiPick(locale, 'Working directory', '작업 디렉토리')}: ${result.cwd}`,
    `- ${uiPick(locale, 'Status', '상태')}: ${
      result.dryRun
        ? uiPick(locale, 'Dry-run complete', 'Dry-run 완료')
        : result.timedOut
          ? `Timeout (${result.durationMs}ms)`
          : `Exit ${result.exitCode ?? '-'} (${result.durationMs}ms)`
    }`,
  ];
  if (result.stdout.trim()) {
    lines.push(`- stdout:\n${result.stdout.slice(0, 1200)}`);
  }
  if (result.stderr.trim()) {
    lines.push(`- stderr:\n${result.stderr.slice(0, 1200)}`);
  }
  return lines.join('\n');
}

export default function App() {
  const {
    mode,
    data,
    busy,
    error,
    syncedMessage,
    locale,
    client,
    runAction,
    display,
    toggleFullscreen,
  } = useAgentUiBridge<CommandSummary, CommandUiPayload>('command-reviewer');

  const payload = data?.uiPayload;
  const pendingPlan = data?.pendingPlan;
  const sessionId = data?.sessionId;

  const [outputTab, setOutputTab] = useState<OutputTab>('stdout');

  useEffect(() => {
    if (!payload) return;
    if (!payload.stdout.trim() && payload.stderr.trim()) {
      setOutputTab('stderr');
    } else {
      setOutputTab('stdout');
    }
  }, [payload?.executedAt]);

  const currentRisk: CommandRiskLevel | null =
    (pendingPlan?.reviewCard.risk.level as CommandRiskLevel | undefined) ??
    payload?.riskLevel ??
    null;

  const isFailed = Boolean(payload && !payload.dryRun && (payload.exitCode !== 0 || payload.timedOut));

  const handleOpenDryRunDemo = () => {
    void runAction(() =>
      client.executeTool('command_review', {
        command: 'kubectl rollout restart deployment/api -n production',
        title: uiPick(locale, 'Rolling restart production API (demo)', '프로덕션 API 롤링 재시작 (예시)'),
        reason: uiPick(
          locale,
          'Roll out new environment configuration with zero downtime',
          '신규 환경변수 반영을 위한 무중단 롤링 재시작',
        ),
        diff: '@@ deployment/api (production) @@\n- LOG_LEVEL=debug\n+ LOG_LEVEL=info',
        dryRun: true,
        ...(sessionId ? { sessionId } : {}),
      }),
    );
  };

  const handleReviewRollback = () => {
    if (!payload?.rollbackCommand) return;
    void runAction(() =>
      client.executeTool('command_review', {
        command: payload.rollbackCommand!,
        cwd: payload.cwd,
        title: `${payload.title} · ${uiPick(locale, 'Rollback', '롤백')}`,
        reason: uiPick(
          locale,
          `Review rollback for previous command (\`${payload.command}\`)`,
          `이전 실행 명령(\`${payload.command}\`)을 되돌리기 위한 롤백 검토`,
        ),
        dryRun: payload.dryRun,
        ...(sessionId ? { sessionId } : {}),
      }),
    );
  };

  const handleAskDebug = () => {
    if (!payload) return;
    void runAction(async () => {
      await client.syncContext(buildExecutionSyncText(payload, locale));
      await client.sendMessage(
        uiPick(
          locale,
          `\`${payload.command}\` failed (${payload.timedOut ? 'TIMEOUT' : `EXIT ${payload.exitCode ?? '-'}`}). Analyze the cause and suggest a fix.`,
          `\`${payload.command}\` 실행이 실패했습니다 (${payload.timedOut ? 'TIMEOUT' : `EXIT ${payload.exitCode ?? '-'}`}). 원인을 분석하고 해결 방안을 제안해줘.`,
        ),
      );
      return data!;
    });
  };

  return (
    <div className="ui-shell">
      <header className="ui-header">
        <div style={{ minWidth: 0 }}>
          <h1 className="ui-title">{payload?.title || 'Command Reviewer'}</h1>
          <p className="ui-subtitle">
            {payload
              ? `${payload.category.toUpperCase()} · ${payload.cwd}`
              : pendingPlan
                ? uiPick(locale, 'Approval pending', '승인 대기 중인 실행 계획')
                : uiPick(
                    locale,
                    'Review risk, side effects, and rollback before running',
                    '실행 전 위험도 · 사이드이펙트 · 롤백 검토',
                  )}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          {currentRisk && (
            <span className={riskBadgeClass(currentRisk)}>{currentRisk.toUpperCase()}</span>
          )}
          {syncedMessage && <span className="ui-badge ui-badge-info">{syncedMessage}</span>}
          {mode === 'standalone' && (
            <span className="ui-badge ui-badge-outline">{uiPick(locale, 'Offline', '오프라인')}</span>
          )}
        </div>
      </header>

      {error && <AlertBanner tone="danger" title={uiPick(locale, 'Error', '오류')} items={[error]} />}

      {pendingPlan && (
        <ApprovalBar
          planId={pendingPlan.planId}
          planHash={pendingPlan.planHash}
          expiresAt={pendingPlan.expiresAt}
          reviewCard={pendingPlan.reviewCard}
          busy={busy}
          locale={locale}
          fullscreen={display.mode === 'fullscreen'}
        maxHeight={display.maxHeight}
          onToggleFullscreen={display.canFullscreen ? () => void toggleFullscreen() : undefined}
          onApprove={(planId, planHash) => {
            void runAction(async () => {
              const next = await client.approvePlan(planId, planHash);
              if (next.uiPayload) {
                const detail = buildExecutionSyncText(next.uiPayload, locale);
                await client.syncContext(detail);
                const statusLabel = next.uiPayload.dryRun
                  ? 'DRY RUN'
                  : next.uiPayload.timedOut
                    ? 'TIMEOUT'
                    : `EXIT ${next.uiPayload.exitCode ?? '-'}`;
                await client.sendMessage(
                  uiPick(
                    locale,
                    `Command Reviewer finished (${statusLabel} · ${next.uiPayload.durationMs}ms): \`${next.uiPayload.command}\`. Review the output and continue.`,
                    `Command Reviewer 실행 완료 (${statusLabel} · ${next.uiPayload.durationMs}ms): \`${next.uiPayload.command}\`. 실행 결과를 확인하고 이어서 진행해줘.`,
                  ),
                );
              }
              return next;
            });
          }}
          onCancel={(planId) => {
            void runAction(async () => {
              const cmdPreview = pendingPlan.reviewCard.commandPreview;
              const next = await client.cancelPlan(planId);
              await client.syncContext(
                `[${uiPick(locale, 'Command Reviewer cancelled', 'Command Reviewer 실행 취소')}] ${cmdPreview}`,
              );
              await client.sendMessage(
                uiPick(
                  locale,
                  `Cancelled \`${cmdPreview}\` in Command Reviewer.`,
                  `Command Reviewer에서 \`${cmdPreview}\` 실행을 취소했습니다.`,
                ),
              );
              return next;
            });
          }}
        />
      )}

      {payload && !pendingPlan && (
        <section className="ui-card">
          <div className="ui-card-header">
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <h2 className="ui-card-title">{uiPick(locale, 'Execution result', '실행 결과')}</h2>
              <span
                className={
                  payload.dryRun
                    ? 'ui-badge ui-badge-outline'
                    : !isFailed
                      ? 'ui-badge ui-badge-success'
                      : 'ui-badge ui-badge-destructive'
                }
              >
                {payload.dryRun
                  ? 'DRY RUN'
                  : payload.timedOut
                    ? 'TIMEOUT'
                    : `EXIT ${payload.exitCode ?? '-'}`}
              </span>
              <span className="ui-mono" style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>
                {payload.durationMs}ms
              </span>
            </div>
            <div className="ui-tabs">
              <button
                type="button"
                className="ui-tab"
                data-active={outputTab === 'stdout'}
                onClick={() => setOutputTab('stdout')}
              >
                Output
              </button>
              <button
                type="button"
                className="ui-tab"
                data-active={outputTab === 'stderr'}
                onClick={() => setOutputTab('stderr')}
              >
                Errors{payload.stderr.trim() ? ' •' : ''}
              </button>
              <button
                type="button"
                className="ui-tab"
                data-active={outputTab === 'details'}
                onClick={() => setOutputTab('details')}
              >
                Details
              </button>
            </div>
          </div>

          <div className="ui-card-content">
            {payload.reason && (
              <p style={{ margin: 0, fontSize: 12, color: 'var(--muted-foreground)' }}>
                {payload.reason}
              </p>
            )}

            {outputTab === 'stdout' && (
              <>
                {payload.stdout.trim() ? (
                  <pre className="ui-code">{payload.stdout}</pre>
                ) : (
                  <div className="ui-empty">
                    {uiPick(locale, 'No standard output (stdout).', '표준 출력(stdout)이 비어 있습니다.')}
                  </div>
                )}
              </>
            )}

            {outputTab === 'stderr' && (
              <>
                {payload.stderr.trim() ? (
                  <pre className="ui-code">{payload.stderr}</pre>
                ) : (
                  <div className="ui-empty">
                    {uiPick(locale, 'No error output (stderr).', '오류 출력(stderr)이 없습니다.')}
                  </div>
                )}
              </>
            )}

            {outputTab === 'details' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 4,
                    }}
                  >
                    <span className="ui-label" style={{ margin: 0 }}>
                      {uiPick(locale, 'Executed command', '실행된 명령어')}
                    </span>
                    <CopyTextButton text={payload.command} locale={locale} />
                  </div>
                  <pre className="ui-code">{payload.command}</pre>
                </div>

                {payload.affectedResources.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span className="ui-label" style={{ margin: 0 }}>
                      {uiPick(locale, 'Affected resources', '영향 대상')}
                    </span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {payload.affectedResources.map((res: string) => (
                        <span key={res} className="ui-badge ui-badge-outline ui-mono">
                          {res}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {payload.diff && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span className="ui-label" style={{ margin: 0 }}>
                      {uiPick(locale, 'Diff', '변경 Diff')}
                    </span>
                    <DiffView diff={payload.diff} />
                  </div>
                )}

                {payload.rollbackCommand && (
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 4,
                      }}
                    >
                      <span className="ui-label" style={{ margin: 0 }}>
                        {uiPick(locale, 'Rollback command', '롤백 명령어')}
                      </span>
                      <CopyTextButton text={payload.rollbackCommand} locale={locale} />
                    </div>
                    <pre className="ui-code">{payload.rollbackCommand}</pre>
                  </div>
                )}
              </div>
            )}

            {payload.truncated && (
              <p style={{ margin: 0, fontSize: 11, color: 'var(--muted-foreground)' }}>
                {uiPick(locale, 'Output truncated.', '출력이 길어 일부가 생략되었습니다.')}
              </p>
            )}
          </div>

          <div className="ui-card-footer" style={{ justifyContent: 'space-between' }}>
            <span style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>
              {syncedMessage || uiPick(locale, 'Execution results are shared with the chat.', '실행 결과를 대화에 넘깁니다.')}
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              <CopyTextButton
                text={outputTab === 'stderr' ? payload.stderr : payload.stdout || payload.command}
                label={uiPick(locale, 'Copy output', '출력 복사')}
                locale={locale}
              />
              {payload.rollbackCommand && (
                <button
                  type="button"
                  className="ui-btn ui-btn-sm"
                  disabled={busy}
                  onClick={handleReviewRollback}
                >
                  {uiPick(locale, 'Review rollback', '롤백 검토')}
                </button>
              )}
              {isFailed && (
                <button
                  type="button"
                  className="ui-btn ui-btn-sm ui-btn-primary"
                  disabled={busy}
                  onClick={handleAskDebug}
                >
                  {uiPick(locale, 'Ask to debug', '원인 분석 요청')}
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {!pendingPlan && !payload && (
        <section className="ui-card">
          <div className="ui-card-content">
            <div className="ui-empty" style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
              <div style={{ fontWeight: 500, color: 'var(--foreground)' }}>
                {uiPick(locale, 'Waiting for agent request', '에이전트 요청 대기 중')}
              </div>
              <p style={{ margin: 0, maxWidth: 320, lineHeight: 1.5 }}>
                {locale === 'ko' ? (
                  <>
                    채팅에서 <span className="ui-mono">kubectl</span>, <span className="ui-mono">terraform</span>,{' '}
                    <span className="ui-mono">docker</span>, <span className="ui-mono">git push --force</span> 등
                    위험 명령 실행을 요청하면 이곳에 승인 카드가 자동으로 열립니다.
                  </>
                ) : (
                  <>
                    When your agent asks to run a command such as <span className="ui-mono">kubectl</span>,{' '}
                    <span className="ui-mono">terraform</span>, <span className="ui-mono">docker</span>, or{' '}
                    <span className="ui-mono">git push --force</span>, an approval card appears here automatically.
                  </>
                )}
              </p>
              <button
                type="button"
                className="ui-btn ui-btn-sm"
                disabled={busy}
                onClick={handleOpenDryRunDemo}
              >
                {uiPick(locale, 'Preview dry-run', 'Dry-run 예시 보기')}
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
