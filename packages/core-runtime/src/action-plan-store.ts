import crypto from 'node:crypto';
import type { ApprovalReviewCard } from './types.js';

export type ActionPlanStatus = 'pending' | 'executed' | 'cancelled' | 'expired';

export interface StoredActionPlan<TNormalized = unknown> {
  planId: string;
  planHash: string;
  componentId: string;
  sessionId: string;
  normalized: TNormalized;
  reviewCard: ApprovalReviewCard;
  status: ActionPlanStatus;
  createdAt: number;
  expiresAt: number;
  cancelReason?: string;
}

const DEFAULT_PLAN_TTL_MS = 10 * 60 * 1000; // 10분 (설계서 v2.2 §3.7)
const DEFAULT_MAX_PLANS = 100;

/**
 * 불변 ActionPlan 저장소 (설계서 v2.2 §3.2)
 * - prepare 단계에서 생성된 정확한 실행 payload를 planHash로 고정한다.
 * - 승인 시 planId + planHash 일치, 미사용, TTL 미초과를 검증해 원자적으로 1회 소비한다.
 * - LLM은 plan을 승인할 수 없으며, UI 전용(visibility: ["app"]) 또는 터미널 오버레이/Elicitation 경로에서만 소비한다.
 */
export class ActionPlanStore {
  private readonly plans = new Map<string, StoredActionPlan>();
  // 프로세스마다 새로 만드는 서명 키. 모델은 이 값을 알 수 없으므로
  // normalized를 알아도 planHash를 재계산할 수 없다.
  private readonly signingKey = crypto.randomBytes(32);

  constructor(
    private readonly ttlMs: number = DEFAULT_PLAN_TTL_MS,
    private readonly maxPlans: number = DEFAULT_MAX_PLANS,
    private readonly now: () => number = () => Date.now(),
  ) {}

  create<TNormalized>(params: {
    componentId: string;
    sessionId: string;
    normalized: TNormalized;
    reviewCard: ApprovalReviewCard;
  }): StoredActionPlan<TNormalized> {
    this.prune();
    if (this.plans.size >= this.maxPlans) {
      const oldestKey = this.plans.keys().next().value;
      if (oldestKey) this.plans.delete(oldestKey);
    }

    const planId = `plan_${crypto.randomBytes(12).toString('hex')}`;
    const planHash = computePlanHash(params.componentId, params.normalized, this.signingKey);
    const createdAt = this.now();
    // 얕은 불변 복사본 생성으로 이후 변조 방지
    const frozenNormalized = structuredClone(params.normalized);

    const record: StoredActionPlan<TNormalized> = {
      planId,
      planHash,
      componentId: params.componentId,
      sessionId: params.sessionId,
      normalized: frozenNormalized,
      reviewCard: structuredClone(params.reviewCard),
      status: 'pending',
      createdAt,
      expiresAt: createdAt + this.ttlMs,
    };

    this.plans.set(planId, record as StoredActionPlan);
    return record;
  }

  get(planId: string): StoredActionPlan | undefined {
    const plan = this.plans.get(planId);
    if (!plan) return undefined;
    if (plan.status === 'pending' && plan.expiresAt <= this.now()) {
      plan.status = 'expired';
    }
    return plan;
  }

  /**
   * 원자적(CAS) 1회 소비: planId + planHash 일치 · pending · TTL 유효 시에만 executed 로 전환
   */
  consumeForExecution(planId: string, expectedPlanHash: string): StoredActionPlan {
    const plan = this.get(planId);
    if (!plan) {
      throw new Error(`존재하지 않거나 만료된 승인 계획입니다: ${planId}`);
    }
    if (plan.status === 'expired') {
      throw new Error(`승인 계획이 만료되었습니다(${planId}). 다시 준비(prepare)해주세요.`);
    }
    if (plan.status === 'executed') {
      throw new Error(`이미 실행된 승인 계획입니다(${planId}). 중복 실행은 차단됩니다.`);
    }
    if (plan.status === 'cancelled') {
      throw new Error(`이미 취소된 승인 계획입니다(${planId}).`);
    }
    const a = Buffer.from(plan.planHash, 'utf-8');
    const b = Buffer.from(expectedPlanHash, 'utf-8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new Error('승인 계획 해시(planHash)가 일치하지 않아 실행을 차단했습니다.');
    }
    plan.status = 'executed';
    return plan;
  }

  cancel(planId: string, reason?: string): StoredActionPlan {
    const plan = this.get(planId);
    if (!plan) {
      throw new Error(`존재하지 않는 승인 계획입니다: ${planId}`);
    }
    if (plan.status === 'executed') {
      throw new Error(`이미 실행 완료된 계획은 취소할 수 없습니다: ${planId}`);
    }
    plan.status = 'cancelled';
    plan.cancelReason = reason;
    return plan;
  }

  private prune(): void {
    const t = this.now();
    for (const [id, plan] of this.plans.entries()) {
      if (plan.expiresAt <= t) {
        this.plans.delete(id);
      }
    }
  }
}

/**
 * 실행 payload를 고정하는 해시. signingKey를 주면 HMAC-SHA256으로 서명해
 * 키를 모르는 쪽(모델)이 해시를 재계산하지 못하게 한다.
 */
export function computePlanHash(componentId: string, normalized: unknown, signingKey?: Buffer): string {
  const canonical = stableStringify({ componentId, normalized });
  if (signingKey) {
    return `hmac-sha256:${crypto.createHmac('sha256', signingKey).update(canonical).digest('hex')}`;
  }
  return `sha256:${crypto.createHash('sha256').update(canonical).digest('hex')}`;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}
