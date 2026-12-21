import type { z } from 'zod';
import type {
  ApprovalReviewCard,
  PendingPlanPayload,
  UiActionSubmission,
  UiDocument,
} from './protocol.js';

export type {
  AgentUiEnvelope,
  ApprovalReviewCard,
  OverlayDecision,
  OverlayIpcRequest,
  OverlayIpcResponse,
  OverlaySessionItem,
  PendingPlanPayload,
  Provenance,
  ProvenancedValue,
  RecordedUiAction,
  RiskSummary,
  UiActionSubmission,
} from './protocol.js';

export interface RedactedSecret {
  key: string;
  value: string;
  scopeOrigin?: string;
}

export interface SecretVaultHandle {
  store(secret: RedactedSecret): string;
  resolve(refId: string, requestOrigin?: string): string | null;
  maskText(text: string): string;
  listMaskedKeys(): string[];
  revokeByOriginMismatch(newOrigin: string): string[];
}

export interface ExecutionContext {
  sessionId: string;
  vault: SecretVaultHandle;
  hostSupportsUi: boolean;
  hostSupportsElicitation: boolean;
}

export interface PreparedAction<TNormalized> {
  normalized: TNormalized;
  requiresApproval: boolean;
  reviewCard?: ApprovalReviewCard;
}

export interface ComponentExecutionResult<TSummary, TUiPayload> {
  summary: TSummary;
  uiPayload: TUiPayload;
}

export interface FormatTextContext<TSummary, TUiPayload> {
  sessionId: string;
  summary?: TSummary;
  uiPayload?: TUiPayload;
  pendingPlan?: PendingPlanPayload;
}

export interface ComponentDefinition<
  TInput = unknown,
  TNormalized = unknown,
  TSummary = unknown,
  TUiPayload = unknown,
> {
  id: string;
  /** MCP 도구명 커스텀 지정 (생략 시 id의 하이픈을 언더스코어로 변환한 이름 사용) */
  toolName?: string;
  title: string;
  description: string;
  inputSchema: z.ZodType<TInput, z.ZodTypeDef, unknown>;
  /**
   * 전용 React UI 번들(dist/index.html) 경로.
   * 생략하면 GUI 호스트에서도 universal-view가 toUiDocument 결과와 승인 바를 렌더링한다 (빌드 불필요).
   */
  uiEntryPath?: string;
  /** UI 전용 리소스 CSP 허용 도메인 (기본 default-src 'none') */
  csp?: {
    connectDomains?: string[];
    resourceDomains?: string[];
  };
  /** 호스트별 확장 메타데이터 (예: 특정 MCP 클라이언트의 패널/사이드바 설정) */
  hostMeta?: Record<string, unknown>;
  /** Antigravity 등 지원 호스트의 사이드 패널(aux_pane) / 사이드바(global) 진입점 (하위 호환) */
  entrypoints?: Array<{
    type: 'aux_pane' | 'global';
    title?: string;
    hideFloatingComposer?: boolean;
  }>;
  /** entrypoint에서 빈 인자({})로 실행될 때 보여줄 안내 텍스트 */
  emptyLaunchHint?: string;
  /** Zod default 적용 이후에도 '빈 초기 실행'인지 판별 (aux_pane/global entrypoint용) */
  isEmptyInput?: (input: TInput) => boolean;
  /** 컴포넌트별 시크릿 추출 훅 (코어와 HTTP 도메인 결합 방지) */
  extractSecrets?: (normalized: TNormalized) => RedactedSecret[];
  /** 출력 전 시크릿 마스킹 훅 */
  redactOutput?: (payload: TUiPayload, vault: SecretVaultHandle) => TUiPayload;
  /**
   * 1단계: 파싱 · 정규화 · Dry-run · 승인 필요 여부 판별 (부작용 없음).
   * 생략 시 입력을 그대로 normalized로 통과시키는 Presenter(Data-In) 모드로 동작한다.
   */
  prepare?: (input: TInput, ctx: ExecutionContext) => Promise<PreparedAction<TNormalized>>;
  /**
   * 2단계: 승인 불필요 시 즉시, 필요 시 approve_action_plan 호출 시에만 1회 실행.
   * 생략 시 Presenter(Data-In) 모드로 normalized 데이터를 UI 페이로드로 그대로 전달한다.
   */
  execute?: (
    normalized: TNormalized,
    ctx: ExecutionContext,
  ) => Promise<ComponentExecutionResult<TSummary, TUiPayload>>;
  /**
   * UI에서 submit_ui_action으로 전달된 사용자 선택/입력/버튼 액션을 처리하는 선택 훅.
   * 생략 시 액션 데이터가 세션(lastAction)에 자동 기록되어 에이전트/타 도구 체이닝에 활용된다.
   */
  onUiAction?: (
    action: UiActionSubmission,
    ctx: ExecutionContext,
  ) => Promise<ComponentExecutionResult<TSummary, TUiPayload>>;
  /**
   * 커스텀 컴포넌트의 데이터를 선언형 UiDocument로 변환하는 선택 훅.
   * 구현하면 tui-overlay 코드 수정 없이 24-bit TUI 오버레이와 유니코드 터미널 카드가 자동 지원된다.
   */
  toUiDocument?: (ctx: FormatTextContext<TSummary, TUiPayload>) => UiDocument | null;
  /**
   * LLM 요약('llm-compact') 및 CLI 터미널 출력('cli-pretty') 포맷터.
   * 생략 시 toUiDocument 결과 또는 기본 요약 문자열로 자동 폴백한다.
   */
  formatTextSummary?: (
    ctx: FormatTextContext<TSummary, TUiPayload>,
    mode: 'llm-compact' | 'cli-pretty',
  ) => string;
}

export type AnyComponentDefinition = ComponentDefinition<
  unknown,
  unknown,
  unknown,
  unknown
>;

export interface HostCapabilities {
  supportsUi: boolean;
  uiMimeTypes: string[];
  supportsElicitation: boolean;
}
