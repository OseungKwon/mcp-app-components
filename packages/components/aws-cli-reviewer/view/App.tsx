import { AlertBanner, ApprovalBar, useAgentUiBridge } from '@agent-ui/ui-kit';
import React from 'react';

interface AwsSummary {
  service: string;
  operation: string;
  resourceId: string;
  region: string;
  executed: boolean;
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

export default function App() {
  const { mode, data, busy, error, syncedMessage, client, runAction } = useAgentUiBridge<
    AwsSummary,
    AwsUiPayload
  >('aws-cli-reviewer');

  return (
    <div className="ui-shell">
      <header className="ui-header">
        <div>
          <h1 className="ui-title">AWS CLI Reviewer</h1>
          <p className="ui-subtitle">2단계 ActionPlan 승인 게이트 기반 AWS 변경 검토</p>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {mode === 'standalone' && <span className="ui-badge ui-badge-warning">호스트 미연결</span>}
          {syncedMessage && <span className="ui-badge ui-badge-info">{syncedMessage}</span>}
        </div>
      </header>

      {error && <AlertBanner tone="danger" title="오류" items={[error]} />}

      {data?.pendingPlan && (
        <ApprovalBar
          planId={data.pendingPlan.planId}
          planHash={data.pendingPlan.planHash}
          expiresAt={data.pendingPlan.expiresAt}
          reviewCard={data.pendingPlan.reviewCard}
          busy={busy}
          onApprove={(planId, planHash) =>
            void runAction(
              () => client.approvePlan(planId, planHash),
              `AWS 승인 계획(${planId})이 실행되었습니다.`,
            )
          }
          onCancel={(planId) =>
            void runAction(
              () => client.cancelPlan(planId, '사용자가 AWS 변경을 취소했습니다.'),
              `AWS 승인 계획(${planId})이 취소되었습니다.`,
            )
          }
        />
      )}

      {data?.status === 'cancelled' && (
        <AlertBanner tone="info" title="취소됨" items={['사용자가 변경 작업을 취소했습니다.']} />
      )}

      {data?.uiPayload?.output && (
        <section className="ui-card">
          <div className="ui-card-header">
            <h2 className="ui-card-title">실행 결과</h2>
            {data.uiPayload.executedAt && (
              <span className="ui-badge ui-badge-outline ui-mono">{data.uiPayload.executedAt}</span>
            )}
          </div>
          <div className="ui-card-content">
            <pre className="ui-code" style={{ whiteSpace: 'pre-wrap' }}>
              {data.uiPayload.output}
            </pre>
          </div>
        </section>
      )}

      {!data && (
        <div className="ui-empty">
          에이전트로부터 AWS 변경 검토 요청이 도착하면 여기에 승인 카드가 표시됩니다.
        </div>
      )}
    </div>
  );
}
