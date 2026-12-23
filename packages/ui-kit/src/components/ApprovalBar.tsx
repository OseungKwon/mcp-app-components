import React, { useState } from 'react';
import type { ApprovalReviewCard } from '../bridge/useAgentUiBridge.js';
import { uiPick, type UiLocale } from '../i18n.js';
import { DiffView } from './DiffView.js';
import { ProvenanceBadge } from './ProvenanceBadge.js';

function CopyButton({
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
      className="ui-btn"
      style={{ padding: '2px 7px', fontSize: 11 }}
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

export function ApprovalBar({
  planId,
  planHash,
  expiresAt,
  reviewCard,
  busy,
  onApprove,
  onCancel,
  fullscreen = false,
  maxHeight,
  onToggleFullscreen,
  locale = 'en',
  children,
}: {
  planId: string;
  planHash: string;
  expiresAt: string;
  reviewCard: ApprovalReviewCard;
  busy: boolean;
  onApprove: (planId: string, planHash: string) => void;
  onCancel: (planId: string) => void;
  /** 넓은 화면(fullscreen)으로 열려 있으면 자세한 내용을 처음부터 펼친다 */
  fullscreen?: boolean;
  /** 호스트가 알려 준 인라인 높이 상한(px). 없으면 높이 제한이 없는 것으로 보고 접지 않는다 */
  maxHeight?: number;
  /** 호스트가 넓은 화면을 지원할 때만 넘긴다. 없으면 버튼을 그리지 않는다 */
  onToggleFullscreen?: () => void;
  locale?: UiLocale;
  /** 자세히 보기 안에 넣을 추가 블록 (전체 소스 등) */
  children?: React.ReactNode;
}) {
  // 기본은 전부 펼친다. 승인 버튼을 위험 이유 바로 아래에 둬서, 호스트가 카드를 잘라도 버튼은 보이게 한다.
  // 호스트가 높이 상한(containerDimensions.maxHeight)을 알려 주고 실제 내용이 그보다 길 때만 자세한 내용을 접는다.
  // 특정 호스트에 맞춘 분기 없이 규격 정보만 본다.
  const [open, setOpen] = useState(true);
  const [folded, setFolded] = useState(false);
  React.useLayoutEffect(() => {
    setOpen(true);
    setFolded(false);
  }, [planId]);
  React.useLayoutEffect(() => {
    if (fullscreen) {
      setOpen(true);
      return;
    }
    if (maxHeight && maxHeight > 0 && document.documentElement.scrollHeight > maxHeight) {
      setOpen(false);
      setFolded(true);
    }
  }, [fullscreen, maxHeight, planId]);
  const reasons = reviewCard.risk.reasons;
  const shownReasons = open ? reasons : reasons.slice(0, 3);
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
          <strong>
            {reviewCard.summary?.headline ?? uiPick(locale, 'Waiting for explicit approval', '사용자 명시적 승인 대기 중')}
          </strong>
        </div>
        <span style={{ fontSize: 11, color: 'var(--ui-muted)', whiteSpace: 'nowrap' }}>
          {uiPick(locale, 'Expires', '만료')}: {new Date(expiresAt).toLocaleTimeString()}
        </span>
      </div>

      {reviewCard.summary && <SummaryBox summary={reviewCard.summary} locale={locale} />}

      {shownReasons.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--ui-muted)' }}>
          {shownReasons.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
          {reasons.length > shownReasons.length && (
            <li>
              {uiPick(
                locale,
                `and ${reasons.length - shownReasons.length} more (Show details)`,
                `외 ${reasons.length - shownReasons.length}건 (자세히 보기)`,
              )}
            </li>
          )}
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
            {uiPick(locale, 'Command to execute', '실행 예정 원문 명령')}{' '}
            <span className="ui-mono">({planHash.slice(0, 19)}…)</span>
          </span>
          <CopyButton text={reviewCard.commandPreview} locale={locale} />
        </div>
        <pre
          className="ui-mono"
          style={{
            margin: 0,
            padding: '8px 10px',
            borderRadius: 6,
            background: 'var(--ui-bg)',
            border: '1px solid var(--ui-border)',
            // 승인할 명령은 접힌 상태에서도 전부 보여야 한다: 가로로 잘리거나 높이로 잘리지 않게 줄바꿈한다
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            fontSize: 12,
          }}
        >
          {reviewCard.commandPreview}
        </pre>
      </div>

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
        <div style={{ display: 'flex', gap: 6 }}>
          {folded && (
            <button type="button" className="ui-btn" style={{ fontSize: 12 }} onClick={() => setOpen((v) => !v)}>
              {open ? uiPick(locale, 'Collapse', '접기') : uiPick(locale, 'Show details', '자세히 보기')}
            </button>
          )}
          {onToggleFullscreen && (
            <button type="button" className="ui-btn" style={{ fontSize: 12 }} onClick={onToggleFullscreen}>
              {fullscreen ? uiPick(locale, 'Card view', '카드로 보기') : uiPick(locale, 'Fullscreen', '넓게 보기')}
            </button>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="ui-btn ui-btn-danger"
            disabled={busy}
            onClick={() => onCancel(planId)}
          >
            {uiPick(locale, 'Cancel', '취소')}
          </button>
          <button
            type="button"
            className="ui-btn ui-btn-primary"
            disabled={busy}
            onClick={() => onApprove(planId, planHash)}
          >
            {busy
              ? uiPick(locale, 'Running / awaiting host confirmation…', '실행 / 호스트 확인 대기 중…')
              : uiPick(locale, 'Approve & run once', '승인 및 1회 실행')}
          </button>
        </div>
      </div>

      {open && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
          <span style={{ fontSize: 11, color: 'var(--ui-muted)' }}>
            {uiPick(locale, 'Side effects', '사이드이펙트')}
          </span>
          <ProvenanceBadge
            provenance={reviewCard.sideEffects.provenance}
            sourceLabel={reviewCard.sideEffects.sourceLabel}
            locale={locale}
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
            <span style={{ fontSize: 11, color: 'var(--ui-muted)' }}>
              {uiPick(locale, 'Diff preview', '변경 Diff')}
            </span>
            <ProvenanceBadge
              provenance={reviewCard.diff.provenance}
              sourceLabel={reviewCard.diff.sourceLabel}
              locale={locale}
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
              <span style={{ fontSize: 11, color: 'var(--ui-muted)' }}>
                {uiPick(locale, 'Rollback command', '롤백 명령')}
              </span>
              <ProvenanceBadge
                provenance={reviewCard.rollback.provenance}
                sourceLabel={reviewCard.rollback.sourceLabel}
                locale={locale}
              />
            </div>
            {reviewCard.rollback.value && <CopyButton text={reviewCard.rollback.value} locale={locale} />}
          </div>
          {reviewCard.rollback.value ? (
            <pre
              className="ui-mono"
              style={{
                margin: 0,
                fontSize: 12,
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
              }}
            >
              {reviewCard.rollback.value}
            </pre>
          ) : (
            <div style={{ fontSize: 12, color: 'var(--ui-muted)' }}>
              {uiPick(locale, 'No automatic rollback', '자동 롤백 불가')}
            </div>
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
            <span style={{ fontSize: 11, color: 'var(--ui-muted)' }}>
              {uiPick(locale, 'Estimated cost', '예상 비용')}
            </span>
            <ProvenanceBadge
              provenance={reviewCard.costEstimate.provenance}
              sourceLabel={reviewCard.costEstimate.sourceLabel}
              locale={locale}
            />
          </div>
          <div style={{ fontSize: 12, fontWeight: 600 }}>
            {reviewCard.costEstimate.value ?? uiPick(locale, 'Unavailable', '산출 불가')}
          </div>
        </div>
      )}

          {children}
        </div>
      )}
    </div>
  );
}

/** AI 설명(에이전트가 쓴 글)과 서버 확인(코드에서 직접 찾은 사실)을 나란히 보여 준다. 접힌 상태에서도 보인다. */
function SummaryBox({
  summary,
  locale,
}: {
  summary: NonNullable<ApprovalReviewCard['summary']>;
  locale: UiLocale;
}) {
  const { explanation, check } = summary;
  const mismatch = check.status === 'mismatch';
  const label = { fontSize: 11, color: 'var(--ui-muted)', marginBottom: 2 } as const;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {mismatch && (
        <div
          role="alert"
          style={{
            padding: '8px 10px',
            borderRadius: 6,
            border: '1px solid var(--ui-danger)',
            color: 'var(--ui-danger)',
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          {uiPick(
            locale,
            '⚠️ AI explanation differs from the actual code. Review carefully before approving.',
            '⚠️ AI 설명과 실제 코드가 달라요. 승인하기 전에 꼭 확인해 주세요.',
          )}
        </div>
      )}
      <div>
        <div style={label}>{uiPick(locale, 'AI explanation · written by agent', 'AI 설명 · 에이전트가 쓴 글')}</div>
        <div style={{ fontSize: 13, lineHeight: 1.5 }}>
          {explanation ?? uiPick(locale, '(No explanation)', '(설명 없음)')}
        </div>
      </div>
      <div>
        <div style={{ ...label, display: 'flex', gap: 6, alignItems: 'center' }}>
          {uiPick(locale, 'Server check', '서버 확인')}
          {check.status !== 'unchecked' && (
            <span style={{ color: mismatch ? 'var(--ui-danger)' : 'var(--ui-accent)', fontWeight: 600 }}>
              {mismatch
                ? uiPick(locale, '✗ Differs from AI explanation', '✗ AI 설명과 달라요')
                : uiPick(locale, '✓ Matches AI explanation', '✓ AI 설명과 같아요')}
            </span>
          )}
        </div>
        <div style={{ fontSize: 13, lineHeight: 1.5 }}>{check.text}</div>
      </div>
    </div>
  );
}
