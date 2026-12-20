import React, { useEffect, useState } from 'react';
import {
  AlertBanner,
  ApprovalBar,
  DiffView,
  useAgentUiBridge,
} from '@agent-ui/ui-kit';
import type { CommandRiskLevel, CommandSummary, CommandUiPayload } from '../schema.js';

type OutputTab = 'stdout' | 'stderr' | 'details';

interface SamplePreset {
  label: string;
  title: string;
  command: string;
  reason: string;
  diff?: string;
  dryRun: boolean;
}

const SAMPLE_PRESETS: SamplePreset[] = [
  {
    label: 'kubectl restart',
    title: '프로덕션 API 롤링 재시작',
    command: 'kubectl rollout restart deployment/api -n production',
    reason: '신규 환경변수 적용을 위한 무중단 롤링 재시작',
    diff: '@@ deployment/api (production) @@\n- LOG_LEVEL=debug\n+ LOG_LEVEL=info',
    dryRun: true,
  },
  {
    label: 'git force push',
    title: '피처 브랜치 리베이스 푸시',
    command: 'git push --force-with-lease origin feat/command-reviewer',
    reason: '리베이스된 커밋 히스토리를 안전하게 원격 피처 브랜치에 반영',
    dryRun: true,
  },
  {
    label: 'docker prune',
    title: '미사용 Docker 리소스 정리',
    command: 'docker system prune -af --volumes',
    reason: 'CI 러너 디스크 용량 확보를 위한 미사용 이미지·볼륨 정리',
    dryRun: true,
  },
];

function riskBadgeClass(level: CommandRiskLevel): string {
  if (level === 'critical' || level === 'high') return 'ui-badge ui-badge-destructive';
  if (level === 'medium') return 'ui-badge ui-badge-warning';
  return 'ui-badge ui-badge-success';
}

function CopyTextButton({ text, label = '복사' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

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
      {copied ? '복사됨' : label}
    </button>
  );
}

export default function App() {
  const {
    mode,
    data,
    busy,
    error,
    syncedMessage,
    client,
    runAction,
  } = useAgentUiBridge<CommandSummary, CommandUiPayload>('command-reviewer');

  const payload = data?.uiPayload;
  const pendingPlan = data?.pendingPlan;
  const sessionId = data?.sessionId;

  const [command, setCommand] = useState('');
  const [cwd, setCwd] = useState('');
  const [title, setTitle] = useState('');
  const [reason, setReason] = useState('');
  const [diff, setDiff] = useState('');
  const [rollbackCommand, setRollbackCommand] = useState('');
  const [dryRun, setDryRun] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [composerOpen, setComposerOpen] = useState(true);
  const [outputTab, setOutputTab] = useState<OutputTab>('stdout');

  useEffect(() => {
    if (pendingPlan || payload) {
      setComposerOpen(false);
    }
  }, [pendingPlan?.planId, payload?.executedAt]);

  useEffect(() => {
    if (!payload) return;
    if (!payload.stdout.trim() && payload.stderr.trim()) {
      setOutputTab('stderr');
    } else {
      setOutputTab('stdout');
    }
  }, [payload?.executedAt]);

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = command.trim();
    if (!trimmed) return;

    await runAction(() =>
      client.executeTool('open_command_reviewer', {
        command: trimmed,
        ...(cwd.trim() ? { cwd: cwd.trim() } : {}),
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(diff.trim() ? { diff: diff.trim() } : {}),
        ...(rollbackCommand.trim() ? { rollbackCommand: rollbackCommand.trim() } : {}),
        dryRun,
        ...(sessionId ? { sessionId } : {}),
      }),
    );
  };

  const applySample = (sample: SamplePreset) => {
    setCommand(sample.command);
    setTitle(sample.title);
    setReason(sample.reason);
    setDiff(sample.diff ?? '');
    setDryRun(sample.dryRun);
    if (sample.diff) {
      setShowAdvanced(true);
    }
  };

  const handleSyncToAgent = async () => {
    if (!payload) return;
    const summaryLines = [
      `Command Reviewer 실행 결과: ${payload.title}`,
      `- 명령어: ${payload.command}`,
      `- 작업 디렉토리: ${payload.cwd}`,
      `- 상태: ${payload.dryRun ? 'Dry-run 완료' : `Exit ${payload.exitCode ?? '-'} (${payload.durationMs}ms)`}`,
    ];
    if (payload.stdout.trim()) {
      summaryLines.push(`- stdout (요약):\n${payload.stdout.slice(0, 600)}`);
    }
    if (payload.stderr.trim()) {
      summaryLines.push(`- stderr (요약):\n${payload.stderr.slice(0, 600)}`);
    }
    await client.syncContext(summaryLines.join('\n'));
  };

  const hasActiveState = Boolean(pendingPlan || payload);
  const currentRisk: CommandRiskLevel | null =
    (pendingPlan?.reviewCard.risk.level as CommandRiskLevel | undefined) ??
    payload?.riskLevel ??
    null;

  return (
    <div className="ui-shell">
      <header className="ui-header">
        <div style={{ minWidth: 0 }}>
          <h1 className="ui-title">{payload?.title || 'Command Reviewer'}</h1>
          <p className="ui-subtitle">
            {payload
              ? `${payload.category.toUpperCase()} · ${payload.cwd}`
              : pendingPlan
                ? '승인 대기 중인 실행 계획'
                : '실행 전 위험도·사이드이펙트·롤백 검토'}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          {currentRisk && (
            <span className={riskBadgeClass(currentRisk)}>{currentRisk.toUpperCase()}</span>
          )}
          {syncedMessage && <span className="ui-badge ui-badge-info">{syncedMessage}</span>}
          {mode === 'standalone' && <span className="ui-badge ui-badge-outline">오프라인</span>}
          {hasActiveState && (
            <button
              type="button"
              className="ui-btn ui-btn-sm"
              onClick={() => setComposerOpen((prev) => !prev)}
            >
              {composerOpen ? '입력 닫기' : '새 명령 검토'}
            </button>
          )}
        </div>
      </header>

      {error && <AlertBanner tone="danger" title="오류" items={[error]} />}

      {pendingPlan && (
        <ApprovalBar
          planId={pendingPlan.planId}
          planHash={pendingPlan.planHash}
          expiresAt={pendingPlan.expiresAt}
          reviewCard={pendingPlan.reviewCard}
          busy={busy}
          onApprove={(planId, planHash) => {
            void runAction(
              () => client.approvePlan(planId, planHash),
              'Command Reviewer 승인 실행 완료',
            );
          }}
          onCancel={(planId) => {
            void runAction(
              () => client.cancelPlan(planId),
              'Command Reviewer 실행 취소됨',
            );
          }}
        />
      )}

      {payload && !pendingPlan && (
        <section className="ui-card">
          <div className="ui-card-header">
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <h2 className="ui-card-title">실행 결과</h2>
              <span
                className={
                  payload.dryRun
                    ? 'ui-badge ui-badge-outline'
                    : payload.exitCode === 0 && !payload.timedOut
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
                  <div className="ui-empty">표준 출력(stdout)이 비어 있습니다.</div>
                )}
              </>
            )}

            {outputTab === 'stderr' && (
              <>
                {payload.stderr.trim() ? (
                  <pre className="ui-code">{payload.stderr}</pre>
                ) : (
                  <div className="ui-empty">오류 출력(stderr)이 없습니다.</div>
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
                      실행된 명령어
                    </span>
                    <CopyTextButton text={payload.command} />
                  </div>
                  <pre className="ui-code">{payload.command}</pre>
                </div>

                {payload.affectedResources.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span className="ui-label" style={{ margin: 0 }}>
                      영향 대상
                    </span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {payload.affectedResources.map((res) => (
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
                      변경 Diff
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
                        롤백 명령어
                      </span>
                      <CopyTextButton text={payload.rollbackCommand} />
                    </div>
                    <pre className="ui-code">{payload.rollbackCommand}</pre>
                  </div>
                )}
              </div>
            )}

            {payload.truncated && (
              <p style={{ margin: 0, fontSize: 11, color: 'var(--muted-foreground)' }}>
                출력이 길어 일부가 생략되었습니다.
              </p>
            )}
          </div>

          <div className="ui-card-footer">
            <CopyTextButton
              text={outputTab === 'stderr' ? payload.stderr : payload.stdout || payload.command}
              label="출력 복사"
            />
            <button
              type="button"
              className={composerOpen ? 'ui-btn' : 'ui-btn ui-btn-primary'}
              disabled={busy}
              onClick={() => {
                void handleSyncToAgent();
              }}
            >
              에이전트에 결과 전달
            </button>
          </div>
        </section>
      )}

      {composerOpen && (
        <section className="ui-card">
          <div className="ui-card-header">
            <div>
              <h2 className="ui-card-title">명령어 실행 검토</h2>
              <p className="ui-card-description">
                입력한 명령의 위험도와 롤백 경로를 분석한 뒤 2단계 승인을 생성합니다.
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handleSubmitReview(e)}>
            <div className="ui-card-content">
              {!hasActiveState && (
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <span style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>예시:</span>
                  {SAMPLE_PRESETS.map((sample) => (
                    <button
                      key={sample.label}
                      type="button"
                      className="ui-btn ui-btn-sm ui-btn-secondary"
                      onClick={() => applySample(sample)}
                    >
                      {sample.label}
                    </button>
                  ))}
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <label className="ui-label" htmlFor="cmd-input">
                  명령어 (Shell / CLI)
                </label>
                <textarea
                  id="cmd-input"
                  className="ui-textarea ui-mono"
                  rows={3}
                  placeholder="예: kubectl rollout restart deployment/api -n production"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  required
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <label className="ui-label" htmlFor="cwd-input">
                  작업 디렉토리 (선택)
                </label>
                <input
                  id="cwd-input"
                  type="text"
                  className="ui-input ui-mono"
                  placeholder="생략 시 현재 작업 디렉토리"
                  value={cwd}
                  onChange={(e) => setCwd(e.target.value)}
                />
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 12,
                    color: 'var(--foreground)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={dryRun}
                    onChange={(e) => setDryRun(e.target.checked)}
                  />
                  Dry-run (승인 시 실제 셸 미실행)
                </label>

                <button
                  type="button"
                  className="ui-btn ui-btn-ghost ui-btn-sm"
                  onClick={() => setShowAdvanced((prev) => !prev)}
                >
                  {showAdvanced ? '상세 옵션 접기' : '제목 · Diff · 롤백 추가'}
                </button>
              </div>

              {showAdvanced && (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    paddingTop: 8,
                    borderTop: '1px solid var(--border)',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <label className="ui-label" htmlFor="title-input">
                      작업 제목
                    </label>
                    <input
                      id="title-input"
                      type="text"
                      className="ui-input"
                      placeholder="예: 프로덕션 API 재시작"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <label className="ui-label" htmlFor="reason-input">
                      실행 사유
                    </label>
                    <input
                      id="reason-input"
                      type="text"
                      className="ui-input"
                      placeholder="예: 신규 환경변수 반영"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <label className="ui-label" htmlFor="rollback-input">
                      롤백 명령어 (생략 시 자동 추론)
                    </label>
                    <input
                      id="rollback-input"
                      type="text"
                      className="ui-input ui-mono"
                      placeholder="예: kubectl rollout undo deployment/api -n production"
                      value={rollbackCommand}
                      onChange={(e) => setRollbackCommand(e.target.value)}
                    />
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <label className="ui-label" htmlFor="diff-input">
                      변경 예정 Diff (선택)
                    </label>
                    <textarea
                      id="diff-input"
                      className="ui-textarea ui-mono"
                      rows={3}
                      placeholder={'@@ config @@\n- old=value\n+ new=value'}
                      value={diff}
                      onChange={(e) => setDiff(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="ui-card-footer">
              <button
                type="button"
                className="ui-btn ui-btn-ghost"
                disabled={busy}
                onClick={() => {
                  setCommand('');
                  setTitle('');
                  setReason('');
                  setDiff('');
                  setRollbackCommand('');
                }}
              >
                초기화
              </button>
              <button
                type="submit"
                className={pendingPlan ? 'ui-btn' : 'ui-btn ui-btn-primary'}
                disabled={busy || !command.trim()}
              >
                {busy ? '분석 중…' : '실행 계획 검토'}
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
