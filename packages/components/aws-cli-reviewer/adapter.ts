import type { ApprovalReviewCard, ProvenancedValue } from '@agent-ui/core-runtime';

export interface AwsActionRequest {
  service: 'ec2' | 's3' | 'rds' | 'iam';
  operation: string;
  resourceId: string;
  region: string;
  params: Record<string, unknown>;
}

export interface AwsDryRunResult {
  verified: boolean;
  sourceLabel: string;
  currentState?: Record<string, unknown>;
  proposedDiff?: string;
  sideEffects: string[];
  monthlyCostDelta?: string;
  costProvenance?: 'verified' | 'estimated' | 'unavailable';
}

export interface AwsExecutionResult {
  executed: boolean;
  output: string;
  requestId?: string;
}

/**
 * 실제 AWS SDK v3 또는 테스트/PoC 어댑터를 교체 주입할 수 있는 인터페이스.
 * 셸 exec 기반 실행은 절대 허용하지 않는다.
 */
export interface AwsAdapter {
  dryRun(req: AwsActionRequest): Promise<AwsDryRunResult>;
  execute(req: AwsActionRequest): Promise<AwsExecutionResult>;
}

const ALLOWED_OPERATIONS: Record<AwsActionRequest['service'], Set<string>> = {
  ec2: new Set(['start-instances', 'stop-instances', 'reboot-instances', 'terminate-instances', 'modify-instance-attribute']),
  s3: new Set(['put-bucket-versioning', 'put-public-access-block', 'delete-bucket', 'delete-object']),
  rds: new Set(['stop-db-instance', 'start-db-instance', 'modify-db-instance', 'delete-db-instance']),
  iam: new Set(['attach-role-policy', 'detach-role-policy', 'put-role-policy', 'delete-role']),
};

/**
 * 리소스/오퍼레이션 인자 Allowlist 검증 (인젝션 및 비허용 액션 차단)
 */
export function validateAwsAction(req: AwsActionRequest): void {
  const allowed = ALLOWED_OPERATIONS[req.service];
  if (!allowed || !allowed.has(req.operation)) {
    throw new Error(
      `보안 차단: 허용되지 않는 AWS 작업입니다 (${req.service}:${req.operation}).`,
    );
  }
  if (!/^[a-z]{2}-[a-z]+-\d+$/.test(req.region)) {
    throw new Error(`유효하지 않은 AWS 리전 형식입니다: ${req.region}`);
  }
  if (!/^[a-zA-Z0-9._:/-]+$/.test(req.resourceId)) {
    throw new Error(`허용되지 않는 리소스 ID 문자가 포함되어 있습니다: ${req.resourceId}`);
  }
}

/**
 * 결정론적 역명령(롤백) 매핑. 되돌릴 수 없는 작업은 반드시 null + 'unavailable'로 명시한다.
 */
export function deriveRollbackCommand(req: AwsActionRequest): ProvenancedValue<string | null> {
  const target = `${req.service}:${req.operation}`;
  switch (target) {
    case 'ec2:stop-instances':
      return {
        value: `aws ec2 start-instances --region ${req.region} --instance-ids ${req.resourceId}`,
        provenance: 'derived',
        sourceLabel: '결정론적 역명령 매핑',
      };
    case 'ec2:start-instances':
      return {
        value: `aws ec2 stop-instances --region ${req.region} --instance-ids ${req.resourceId}`,
        provenance: 'derived',
        sourceLabel: '결정론적 역명령 매핑',
      };
    case 'rds:stop-db-instance':
      return {
        value: `aws rds start-db-instance --region ${req.region} --db-instance-identifier ${req.resourceId}`,
        provenance: 'derived',
        sourceLabel: '결정론적 역명령 매핑',
      };
    case 'rds:start-db-instance':
      return {
        value: `aws rds stop-db-instance --region ${req.region} --db-instance-identifier ${req.resourceId}`,
        provenance: 'derived',
        sourceLabel: '결정론적 역명령 매핑',
      };
    case 'iam:attach-role-policy': {
      const policyArn = typeof req.params.policyArn === 'string' ? req.params.policyArn : null;
      return policyArn
        ? {
            value: `aws iam detach-role-policy --role-name ${req.resourceId} --policy-arn ${policyArn}`,
            provenance: 'derived',
            sourceLabel: '결정론적 역명령 매핑',
          }
        : { value: null, provenance: 'unavailable', sourceLabel: 'policyArn 누락' };
    }
    case 'ec2:terminate-instances':
    case 's3:delete-bucket':
    case 's3:delete-object':
    case 'rds:delete-db-instance':
    case 'iam:delete-role':
      return {
        value: null,
        provenance: 'unavailable',
        sourceLabel: '자동 롤백 불가 (영구 삭제/종료)',
      };
    default:
      return {
        value: null,
        provenance: 'unavailable',
        sourceLabel: '사전 스냅샷 기반 수동 복구 필요',
      };
  }
}

export function formatAwsCommandPreview(req: AwsActionRequest): string {
  const base = `aws ${req.service} ${req.operation} --region ${req.region} --target ${req.resourceId}`;
  const paramKeys = Object.keys(req.params);
  if (paramKeys.length === 0) return base;
  return `${base} --params '${JSON.stringify(req.params)}'`;
}

export function buildAwsReviewCard(
  req: AwsActionRequest,
  dryRun: AwsDryRunResult,
): ApprovalReviewCard {
  const isDelete =
    req.operation.includes('delete') ||
    req.operation.includes('terminate');
  const isIam = req.service === 'iam';
  const isStop = req.operation.startsWith('stop-');

  let level: 'low' | 'medium' | 'high' | 'critical' = 'medium';
  const reasons: string[] = [
    `${req.service.toUpperCase()} 리소스 변경 작업은 항상 사용자 명시적 승인이 필요합니다.`,
  ];
  if (isDelete) {
    level = 'critical';
    reasons.push('되돌릴 수 없는 영구 삭제/종료 작업입니다.');
  } else if (isIam) {
    level = 'high';
    reasons.push('권한(IAM) 변경은 보안 영향 범위가 넓습니다.');
  } else if (isStop) {
    level = 'high';
    reasons.push('실행 중인 서비스가 중단됩니다.');
  }

  return {
    commandPreview: formatAwsCommandPreview(req),
    sideEffects: {
      value: dryRun.sideEffects,
      provenance: dryRun.verified ? 'verified' : 'derived',
      sourceLabel: dryRun.sourceLabel,
    },
    rollback: deriveRollbackCommand(req),
    costEstimate: {
      value: dryRun.monthlyCostDelta ?? null,
      provenance: dryRun.costProvenance ?? 'unavailable',
      sourceLabel: dryRun.verified ? 'Dry-run / Pricing' : 'Pricing API 미연동 (PoC)',
    },
    diff: dryRun.proposedDiff
      ? {
          value: dryRun.proposedDiff,
          provenance: dryRun.verified ? 'verified' : 'estimated',
          sourceLabel: dryRun.verified ? 'describe + dry-run 비교' : '예상 상태 전환',
        }
      : undefined,
    risk: { level, reasons },
  };
}

/**
 * 기본 PoC 어댑터 (실제 AWS SDK v3 연동 전 안전 시뮬레이션용).
 * 운영 배포 시 AwsAdapter 구현체(AWS SDK v3 Describe + DryRun)로 교체 주입한다.
 */
export class MockAwsAdapter implements AwsAdapter {
  async dryRun(req: AwsActionRequest): Promise<AwsDryRunResult> {
    const isDelete = req.operation.includes('delete') || req.operation.includes('terminate');
    return {
      verified: false,
      sourceLabel: '규칙 기반 분석 (AWS SDK Dry-run 미연결 PoC)',
      proposedDiff: `- ${req.service}/${req.resourceId}: state=active\n+ ${req.service}/${req.resourceId}: action=${req.operation}`,
      sideEffects: [
        `리전 ${req.region}의 ${req.service.toUpperCase()} 리소스(${req.resourceId})에 ${req.operation} 수행`,
        ...(isDelete ? ['영구 삭제/종료될 수 있으며 연관 데이터 손실 위험이 있습니다.'] : []),
      ],
      monthlyCostDelta: isDelete ? '과금 중단 예상 (정확 금액 미산출)' : undefined,
      costProvenance: isDelete ? 'estimated' : 'unavailable',
    };
  }

  async execute(req: AwsActionRequest): Promise<AwsExecutionResult> {
    return {
      executed: true,
      requestId: `poc_${req.service}_${Date.now()}`,
      output: `[PoC] 승인된 ActionPlan(${formatAwsCommandPreview(req)})이 1회 실행되었습니다. 운영 환경에서는 AWS SDK v3 어댑터를 연결하세요.`,
    };
  }
}
