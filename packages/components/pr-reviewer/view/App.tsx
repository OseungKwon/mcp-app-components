import { AlertBanner, DiffView, useAgentUiBridge } from '@agent-ui/ui-kit';
import React, { useMemo, useState } from 'react';

type RiskLevel = 'low' | 'medium' | 'high' | 'critical';
type ReviewDecision = 'approve' | 'request_changes' | 'comment';

interface FileChange {
  path: string;
  risk: RiskLevel;
  reason?: string;
  additions?: number;
  deletions?: number;
  diff?: string;
}

interface UiPayload {
  title?: string;
  author?: string;
  prNumber?: number | string;
  repository?: string;
  branch?: string;
  summary?: string;
  files?: FileChange[];
}

const RISK_META: Record<RiskLevel, { label: string; badgeClass: string; order: number }> = {
  critical: { label: 'CRITICAL', badgeClass: 'ui-badge ui-badge-destructive', order: 0 },
  high: { label: 'HIGH', badgeClass: 'ui-badge ui-badge-destructive', order: 1 },
  medium: { label: 'MEDIUM', badgeClass: 'ui-badge ui-badge-warning', order: 2 },
  low: { label: 'LOW', badgeClass: 'ui-badge ui-badge-success', order: 3 },
};

const DECISION_OPTIONS: Array<{
  id: ReviewDecision;
  label: string;
  description: string;
  accentColor: string;
  accentBg: string;
}> = [
  {
    id: 'approve',
    label: 'Approve',
    description: '변경 사항을 승인합니다',
    accentColor: 'var(--success)',
    accentBg: 'var(--success-soft)',
  },
  {
    id: 'request_changes',
    label: 'Request Changes',
    description: '머지 전 수정이 필요합니다',
    accentColor: 'var(--destructive)',
    accentBg: 'var(--destructive-soft)',
  },
  {
    id: 'comment',
    label: 'Comment',
    description: '승인/반려 없이 의견만 남깁니다',
    accentColor: 'var(--info)',
    accentBg: 'var(--info-soft)',
  },
];

const DECISION_LABELS: Record<ReviewDecision, string> = {
  approve: 'Approve',
  request_changes: 'Request Changes',
  comment: 'Comment',
};

export default function App() {
  const { data, busy, error, syncedMessage, submitAction } = useAgentUiBridge<unknown, UiPayload>('pr-reviewer');
  const payload = data?.uiPayload;
  const files = payload?.files ?? [];

  const [riskFilter, setRiskFilter] = useState<'all' | RiskLevel>('all');
  const [expandedDiffs, setExpandedDiffs] = useState<Record<string, boolean>>({});
  const [decision, setDecision] = useState<ReviewDecision>('approve');
  const [comment, setComment] = useState('');

  const toggleDiff = (filePath: string) => {
    setExpandedDiffs((prev) => ({ ...prev, [filePath]: !prev[filePath] }));
  };

  const riskCounts = useMemo(() => {
    const counts: Record<RiskLevel, number> = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const file of files) counts[file.risk] += 1;
    return counts;
  }, [files]);

  const visibleFiles = useMemo(() => {
    const filtered = riskFilter === 'all' ? files : files.filter((f) => f.risk === riskFilter);
    return [...filtered].sort((a, b) => RISK_META[a.risk].order - RISK_META[b.risk].order);
  }, [files, riskFilter]);

  const trimmedComment = comment.trim();
  const commentRequired = decision !== 'approve';
  const canSubmit = !busy && (!commentRequired || trimmedComment.length > 0);
  const prBadge = payload?.prNumber ? `#${String(payload.prNumber).replace(/^#/, '')}` : null;
  const hasPrData = Boolean(payload?.title || payload?.author || files.length > 0);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;

    const noteParts = [`[${DECISION_LABELS[decision]}]`];
    if (payload?.title) noteParts.push(prBadge ? `${prBadge} ${payload.title}` : payload.title);
    if (trimmedComment) noteParts.push(`- ${trimmedComment}`);

    await submitAction(
      'submit_review',
      {
        decision,
        decisionLabel: DECISION_LABELS[decision],
        comment: trimmedComment,
        pr: {
          title: payload?.title,
          author: payload?.author,
          prNumber: payload?.prNumber,
          repository: payload?.repository,
          branch: payload?.branch,
        },
        reviewedFileCount: files.length,
        highRiskFileCount: riskCounts.critical + riskCounts.high,
      },
      noteParts.join(' '),
    );
  };

  const lastActionDecision =
    typeof data?.lastAction?.payload?.decisionLabel === 'string'
      ? data.lastAction.payload.decisionLabel
      : typeof data?.lastAction?.payload?.decision === 'string'
        ? data.lastAction.payload.decision
        : null;
  const lastActionComment =
    typeof data?.lastAction?.payload?.comment === 'string' ? data.lastAction.payload.comment : '';

  return (
    <div className="ui-shell">
      <header className="ui-header">
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {prBadge && <span className="ui-badge ui-badge-info ui-mono">{prBadge}</span>}
            <h1 className="ui-title">{payload?.title || 'PR Reviewer'}</h1>
          </div>
          {(payload?.author || payload?.repository || payload?.branch) && (
            <p className="ui-subtitle" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {payload.author && (
                <span>
                  @{payload.author.replace(/^@/, '')}
                </span>
              )}
              {payload.repository && <span className="ui-mono">{payload.repository}</span>}
              {payload.branch && <span className="ui-mono">{payload.branch}</span>}
            </p>
          )}
        </div>
        {syncedMessage && <span className="ui-badge ui-badge-info">{syncedMessage}</span>}
      </header>

      {error && <AlertBanner tone="danger" title="오류" items={[error]} />}

      {!hasPrData ? (
        <div className="ui-empty">에이전트가 PR 제목, 작성자, 변경 파일 목록을 전달하면 여기에 표시됩니다.</div>
      ) : (
        <>
          {payload?.summary && (
            <section className="ui-card">
              <div className="ui-card-header">
                <h2 className="ui-card-title">변경 요약</h2>
              </div>
              <div className="ui-card-content" style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>
                {payload.summary}
              </div>
            </section>
          )}

          <section className="ui-card">
            <div className="ui-card-header" style={{ flexWrap: 'wrap' }}>
              <h2 className="ui-card-title">변경 파일 ({files.length})</h2>
              <div className="ui-tabs">
                <button
                  type="button"
                  className="ui-tab"
                  data-active={riskFilter === 'all'}
                  onClick={() => setRiskFilter('all')}
                >
                  전체 {files.length}
                </button>
                {(['critical', 'high', 'medium', 'low'] as RiskLevel[]).map((level) => {
                  const count = riskCounts[level];
                  if (count === 0) return null;
                  return (
                    <button
                      key={level}
                      type="button"
                      className="ui-tab"
                      data-active={riskFilter === level}
                      onClick={() => setRiskFilter(riskFilter === level ? 'all' : level)}
                    >
                      {RISK_META[level].label} {count}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="ui-card-content" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {visibleFiles.length === 0 ? (
                <div className="ui-empty">표시할 변경 파일이 없습니다.</div>
              ) : (
                visibleFiles.map((file) => {
                  const meta = RISK_META[file.risk];
                  return (
                    <div
                      key={file.path}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border)',
                        background: 'var(--background)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <span className="ui-mono" style={{ fontSize: 12, fontWeight: 500, wordBreak: 'break-all' }}>
                          {file.path}
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                          {(file.additions !== undefined || file.deletions !== undefined) && (
                            <span className="ui-mono" style={{ fontSize: 11 }}>
                              <span style={{ color: 'var(--success)' }}>+{file.additions ?? 0}</span>{' '}
                              <span style={{ color: 'var(--destructive)' }}>-{file.deletions ?? 0}</span>
                            </span>
                          )}
                          <span className={meta.badgeClass}>{meta.label}</span>
                          {file.diff && (
                            <button
                              type="button"
                              className="ui-btn ui-btn-ghost"
                              style={{ padding: '2px 8px', fontSize: 11 }}
                              onClick={() => toggleDiff(file.path)}
                            >
                              {expandedDiffs[file.path] ? 'Diff 접기' : 'Diff 보기'}
                            </button>
                          )}
                        </div>
                      </div>
                      {file.reason && (
                        <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{file.reason}</div>
                      )}
                      {file.diff && expandedDiffs[file.path] && (
                        <div style={{ marginTop: 4 }}>
                          <DiffView diff={file.diff} />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </section>

          <form onSubmit={(e) => void handleSubmit(e)} className="ui-card">
            <div className="ui-card-header">
              <h2 className="ui-card-title">리뷰 결정</h2>
            </div>
            <div className="ui-card-content" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8 }}>
                {DECISION_OPTIONS.map((option) => {
                  const selected = decision === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setDecision(option.id)}
                      style={{
                        textAlign: 'left',
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        border: `1px solid ${selected ? option.accentColor : 'var(--border)'}`,
                        background: selected ? option.accentBg : 'var(--background)',
                        color: 'var(--foreground)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: selected ? option.accentColor : 'var(--foreground)',
                        }}
                      >
                        {option.label}
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>{option.description}</span>
                    </button>
                  );
                })}
              </div>

              <div>
                <label htmlFor="pr-review-comment" className="ui-label">
                  리뷰 코멘트{' '}
                  <span style={{ fontWeight: 400, color: 'var(--muted-foreground)' }}>
                    {commentRequired ? '(필수)' : '(선택)'}
                  </span>
                </label>
                <textarea
                  id="pr-review-comment"
                  className="ui-textarea"
                  style={{ width: '100%' }}
                  rows={4}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder={
                    decision === 'request_changes'
                      ? '수정이 필요한 항목과 이유를 입력하세요...'
                      : decision === 'comment'
                        ? 'PR에 남길 코멘트를 입력하세요...'
                        : '승인 코멘트를 입력하세요 (비워두어도 됩니다)...'
                  }
                />
              </div>
            </div>

            <div className="ui-card-footer" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>
                {commentRequired && trimmedComment.length === 0
                  ? `${DECISION_LABELS[decision]} 선택 시 코멘트를 입력해야 합니다.`
                  : '제출 시 리뷰 결정과 코멘트가 에이전트에 전달됩니다.'}
              </span>
              <button
                type="submit"
                className={`ui-btn ${decision === 'request_changes' ? 'ui-btn-danger' : 'ui-btn-primary'}`}
                disabled={!canSubmit}
              >
                {busy ? '전송 중…' : `${DECISION_LABELS[decision]} 전달`}
              </button>
            </div>
          </form>
        </>
      )}

      {data?.lastAction && (
        <AlertBanner
          tone={data.lastAction.payload?.decision === 'request_changes' ? 'warning' : 'info'}
          title={`전달 완료: ${lastActionDecision ?? data.lastAction.actionId}`}
          items={[lastActionComment || '코멘트 없이 리뷰가 전달되었습니다.']}
        />
      )}
    </div>
  );
}
