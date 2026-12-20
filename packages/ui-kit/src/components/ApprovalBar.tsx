import React, { useState } from 'react';
import type { ApprovalReviewCard } from '../bridge/useAgentUiBridge.js';
import { DiffView } from './DiffView.js';
import { ProvenanceBadge } from './ProvenanceBadge.js';

function CopyButton({ text, label = '복사' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="ui-btn"
      style={{ padding: '2px 7px', fontSize: 11 }}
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

export function ApprovalBar({
  planId,
  planHash,
  expiresAt,
  reviewCard,
  busy,
  onApprove,
  onCancel,
}: {
  planId: string;
  planHash: string;
  expiresAt: string;
  reviewCard: ApprovalReviewCard;
  busy: boolean;
  onApprove: (planId: string, planHash: string) => void;
  onCancel: (planId: string) => void;
}) {
  const riskColor =
    reviewCard.risk.level === 'critical' || reviewCard.risk.level === 'high'
      ? 'var(--ui-danger)'
      : reviewCard.risk.level === 'medium'
        ? 'var(--ui-warn)'
        : 'var(--ui-accent)';

  return (
    <div
      className="ui-card"
      style={{
        padding: 12,
        borderColor: riskColor,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            className="ui-badge"
            style={{ background: riskColor, color: '#fff', textTransform: 'uppercase' }}
          >
            {reviewCard.risk.level}
          </span>
          <strong>사용자 명시적 승인 대기 중</strong>
        </div>
        <span style={{ fontSize: 11, color: 'var(--ui-muted)', whiteSpace: 'nowrap' }}>
          만료: {new Date(expiresAt).toLocaleTimeString()}
        </span>
      </div>

      {reviewCard.risk.reasons.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--ui-muted)' }}>
          {reviewCard.risk.reasons.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      )}

      <div>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            marginBottom: 4,
          }}
        >
          <span style={{ fontSize: 11, color: 'var(--ui-muted)' }}>
            실행 예정 원문 명령 <span className="ui-mono">({planHash.slice(0, 19)}…)</span>
          </span>
          <CopyButton text={reviewCard.commandPreview} />
        </div>
        <pre
          className="ui-mono"
          style={{
            margin: 0,
            padding: '8px 10px',
            borderRadius: 6,
            background: 'var(--ui-bg)',
            border: '1px solid var(--ui-border)',
            overflowX: 'auto',
            whiteSpace: 'pre',
            fontSize: 12,
          }}
        >
          {reviewCard.commandPreview}
        </pre>
      </div>

      <div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
          <span style={{ fontSize: 11, color: 'var(--ui-muted)' }}>사이드이펙트</span>
          <ProvenanceBadge
            provenance={reviewCard.sideEffects.provenance}
            sourceLabel={reviewCard.sideEffects.sourceLabel}
          />
        </div>
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>
          {reviewCard.sideEffects.value.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      </div>

      {reviewCard.diff?.value && (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
            <span style={{ fontSize: 11, color: 'var(--ui-muted)' }}>변경 Diff</span>
            <ProvenanceBadge
              provenance={reviewCard.diff.provenance}
              sourceLabel={reviewCard.diff.sourceLabel}
            />
          </div>
          <DiffView diff={reviewCard.diff.value} />
        </div>
      )}

      {/* 사이드 패널 폭에서도 명령어가 꺾이지 않도록 1열 스택 배치 */}
      {reviewCard.rollback && (
        <div
          style={{
            padding: 8,
            borderRadius: 6,
            background: 'var(--ui-bg)',
            border: '1px solid var(--ui-border)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <span style={{ fontSize: 11, color: 'var(--ui-muted)' }}>롤백 명령</span>
              <ProvenanceBadge
                provenance={reviewCard.rollback.provenance}
                sourceLabel={reviewCard.rollback.sourceLabel}
              />
            </div>
            {reviewCard.rollback.value && <CopyButton text={reviewCard.rollback.value} />}
          </div>
          {reviewCard.rollback.value ? (
            <pre
              className="ui-mono"
              style={{
                margin: 0,
                fontSize: 12,
                overflowX: 'auto',
                whiteSpace: 'pre',
              }}
            >
              {reviewCard.rollback.value}
            </pre>
          ) : (
            <div style={{ fontSize: 12, color: 'var(--ui-muted)' }}>자동 롤백 불가</div>
          )}
        </div>
      )}

      {reviewCard.costEstimate && (
        <div
          style={{
            padding: 8,
            borderRadius: 6,
            background: 'var(--ui-bg)',
            border: '1px solid var(--ui-border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
            <span style={{ fontSize: 11, color: 'var(--ui-muted)' }}>예상 비용</span>
            <ProvenanceBadge
              provenance={reviewCard.costEstimate.provenance}
              sourceLabel={reviewCard.costEstimate.sourceLabel}
            />
          </div>
          <div style={{ fontSize: 12, fontWeight: 600 }}>
            {reviewCard.costEstimate.value ?? '산출 불가'}
          </div>
        </div>
      )}

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
          paddingTop: 2,
        }}
      >
        <span style={{ fontSize: 11, color: 'var(--ui-muted)' }}>
          최초 1회 호스트 허용 후에는 이 버튼 1회로 실행됩니다.
        </span>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="ui-btn ui-btn-danger"
            disabled={busy}
            onClick={() => onCancel(planId)}
          >
            취소
          </button>
          <button
            type="button"
            className="ui-btn ui-btn-primary"
            disabled={busy}
            onClick={() => onApprove(planId, planHash)}
          >
            {busy ? '실행 / 호스트 확인 대기 중…' : '승인 및 1회 실행'}
          </button>
        </div>
      </div>
    </div>
  );
}
