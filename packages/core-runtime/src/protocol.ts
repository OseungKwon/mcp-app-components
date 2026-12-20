/**
 * 브라우저·TUI·코어 런타임이 공유하는 순수 프로토콜 타입 정의 (런타임/Node 의존성 없음).
 */

export type Provenance = 'verified' | 'derived' | 'estimated' | 'unavailable';

export interface ProvenancedValue<T> {
  value: T;
  provenance: Provenance;
  sourceLabel?: string;
}

export interface RiskSummary {
  level: 'low' | 'medium' | 'high' | 'critical';
  reasons: string[];
}

export interface ApprovalReviewCard {
  commandPreview: string;
  sideEffects: ProvenancedValue<string[]>;
  rollback?: ProvenancedValue<string | null>;
  costEstimate?: ProvenancedValue<string | null>;
  diff?: ProvenancedValue<string | null>;
  risk: RiskSummary;
  /**
   * 커스텀 승인 카드가 추가로 보여 줄 정보(대상 계정 · 리전 · 리소스 목록 등).
   * GUI뿐 아니라 터미널 카드 · Elicitation 프롬프트 · TUI 오버레이에도 같은 블록이 렌더링된다.
   */
  details?: UiBlock[];
}

export type UiTone = 'ok' | 'warn' | 'error' | 'info';
export type UiColor = 'green' | 'amber' | 'red' | 'blue' | 'purple' | 'cyan';
export type UiTagTone = 'green' | 'amber' | 'red' | 'blue' | 'purple' | 'gray';

export interface UiTag {
  label: string;
  tone?: UiTagTone;
}

export interface UiChartSeries {
  label: string;
  color?: UiColor;
  values: number[];
}

export interface UiChartBlock {
  type: 'chart';
  title: string;
  unit?: string;
  series: UiChartSeries[];
}

export interface UiKvItem {
  key: string;
  value: string;
  tone?: UiTone | 'muted';
  masked?: boolean;
}

export interface UiKvBlock {
  type: 'kv';
  title?: string;
  items: UiKvItem[];
}

export interface UiTableBlock {
  type: 'table';
  title?: string;
  columns: string[];
  rows: string[][];
}

export interface UiCodeBlock {
  type: 'code';
  title?: string;
  language?: string;
  content: string;
}

export interface UiDiffBlock {
  type: 'diff';
  title?: string;
  lines: string[];
}

export interface UiCalloutBlock {
  type: 'callout';
  tone?: UiTone;
  title?: string;
  body: string;
}

export interface UiActionButton {
  id: string;
  label: string;
  tone?: 'primary' | 'danger' | 'default';
  payload?: Record<string, unknown>;
}

export interface UiActionsBlock {
  type: 'actions';
  title?: string;
  buttons: UiActionButton[];
}

export interface UiFormField {
  name: string;
  label: string;
  kind?: 'text' | 'textarea' | 'select' | 'checkbox';
  placeholder?: string;
  defaultValue?: string;
  options?: string[];
  required?: boolean;
}

export interface UiFormBlock {
  type: 'form';
  title?: string;
  actionId: string;
  submitLabel?: string;
  fields: UiFormField[];
}

export type UiBlock =
  | UiChartBlock
  | UiKvBlock
  | UiTableBlock
  | UiCodeBlock
  | UiDiffBlock
  | UiCalloutBlock
  | UiActionsBlock
  | UiFormBlock;

export interface UiDocument {
  title: string;
  subtitle?: string;
  status?: UiTone;
  tags?: UiTag[];
  meta?: Array<{ key: string; value: string }>;
  blocks: UiBlock[];
  sessionId?: string;
}

export interface PendingPlanPayload {
  planId: string;
  planHash: string;
  expiresAt: string;
  reviewCard: ApprovalReviewCard;
}

export interface UiActionSubmission {
  actionId: string;
  payload?: Record<string, unknown>;
  note?: string;
}

export interface RecordedUiAction extends UiActionSubmission {
  submittedAt: string;
}

export interface AgentUiEnvelope<TSummary = unknown, TUiPayload = unknown> {
  componentId: string;
  sessionId: string;
  status?: 'pending_approval' | 'completed' | 'cancelled' | 'error' | 'empty';
  summary?: TSummary;
  uiPayload?: TUiPayload;
  pendingPlan?: PendingPlanPayload;
  lastAction?: RecordedUiAction;
}

export type OverlayDecision =
  | { action: 'approve'; planId: string; planHash: string }
  | { action: 'cancel'; planId: string; reason?: string }
  | { action: 'close' };

export interface OverlaySessionItem {
  componentId: string;
  title: string;
  sessionId: string;
  status: 'pending_approval' | 'completed' | 'cancelled' | 'empty';
  summary?: Record<string, unknown>;
  uiPayload?: Record<string, unknown>;
  pendingPlan?: PendingPlanPayload;
  latencyHistory?: number[];
  updatedAt?: string;
}

export interface OverlayIpcRequest {
  type: 'open_overlay';
  session: OverlaySessionItem;
  history?: OverlaySessionItem[];
}

export interface OverlayIpcResponse {
  decision: OverlayDecision;
  error?: string;
}
