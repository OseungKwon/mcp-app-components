import { pick, type RedactedSecret } from '@agent-ui/core-runtime';
import type {
  CommandAnalysis,
  CommandCategory,
  CommandRiskLevel,
} from './schema.js';

const RISK_ORDER: Record<CommandRiskLevel, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

function maxRisk(a: CommandRiskLevel, b: CommandRiskLevel): CommandRiskLevel {
  return RISK_ORDER[a] >= RISK_ORDER[b] ? a : b;
}

const SECRET_ASSIGNMENT_REGEX =
  /\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|PRIVATE_KEY)[A-Z0-9_]*)=([^\s'"]+|'[^']*'|"[^"]*")/gi;
const BEARER_REGEX = /\b(Bearer\s+)([A-Za-z0-9._~+/=-]{8,})/gi;
const KNOWN_TOKEN_REGEX = /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9-]{20,}|AKIA[0-9A-Z]{16})\b/g;

/**
 * 시크릿처럼 보이는 값이 실제로는 셸에서 실행될 코드를 품고 있는지 판별한다.
 * 이런 값을 마스킹하면 승인자가 실행될 내용을 볼 수 없으므로 마스킹하지 않는다.
 * - 작은따옴표 값: 셸이 해석하지 않으므로 안전
 * - 큰따옴표 값: 명령 치환($( ), 백틱)은 따옴표 안에서도 실행된다
 * - 따옴표 없는 값: 명령 치환과 연산자(; | & < > ( )) 모두 위험
 */
export function isExecutableSecretValue(rawVal: string): boolean {
  if (rawVal.startsWith("'")) return false;
  if (rawVal.startsWith('"')) return /\$\(|`/.test(rawVal);
  return /\$\(|`|[;|&<>()]/.test(rawVal);
}

export function maskSecretsInText(input: string): {
  masked: string;
  found: boolean;
  executableInSecret: boolean;
} {
  let found = false;
  let executableInSecret = false;
  let masked = input.replace(SECRET_ASSIGNMENT_REGEX, (match: string, key: string, rawVal: string) => {
    if (isExecutableSecretValue(rawVal)) {
      executableInSecret = true;
      return match;
    }
    found = true;
    const unquoted = rawVal.replace(/^['"]|['"]$/g, '');
    const tail = unquoted.length > 4 ? unquoted.slice(-4) : '';
    return `${key}=****${tail}`;
  });
  masked = masked.replace(BEARER_REGEX, (_match, prefix: string, token: string) => {
    found = true;
    const tail = token.length > 4 ? token.slice(-4) : '';
    return `${prefix}****${tail}`;
  });
  masked = masked.replace(KNOWN_TOKEN_REGEX, (token: string) => {
    found = true;
    return `****${token.slice(-4)}`;
  });
  return { masked, found, executableInSecret };
}

export function extractSecretsFromCommand(command: string): RedactedSecret[] {
  const secrets: RedactedSecret[] = [];
  for (const match of command.matchAll(SECRET_ASSIGNMENT_REGEX)) {
    const key = match[1];
    if (match[2] && isExecutableSecretValue(match[2])) continue;
    const value = match[2]?.replace(/^['"]|['"]$/g, '');
    if (key && value && value.length >= 4) {
      secrets.push({ key, value });
    }
  }
  for (const match of command.matchAll(BEARER_REGEX)) {
    const value = match[2];
    if (value && value.length >= 8) {
      secrets.push({ key: 'Bearer', value });
    }
  }
  for (const match of command.matchAll(KNOWN_TOKEN_REGEX)) {
    const value = match[1];
    if (value) {
      secrets.push({ key: 'Token', value });
    }
  }
  return secrets;
}

export function detectCategory(command: string): CommandCategory {
  const lower = command.trim().toLowerCase();
  if (/^(?:sudo\s+)?git\b/.test(lower)) return 'git';
  if (/^(?:sudo\s+)?(?:kubectl|helm|k9s)\b/.test(lower)) return 'kubernetes';
  if (/^(?:sudo\s+)?(?:docker|docker-compose|podman)\b/.test(lower)) return 'docker';
  if (/^(?:sudo\s+)?(?:terraform|tofu|pulumi)\b/.test(lower)) return 'terraform';
  if (/^(?:sudo\s+)?(?:aws|gcloud|az)\b/.test(lower)) return 'cloud';
  if (/^(?:sudo\s+)?(?:psql|mysql|sqlite3|mongosh|redis-cli|prisma)\b/.test(lower)) return 'database';
  if (/^(?:sudo\s+)?(?:npm|pnpm|yarn|bun|pip|uv|cargo|brew)\b/.test(lower)) return 'package';
  if (/^(?:sudo\s+)?(?:rm|mv|cp|chmod|chown|mkdir|ln|tar|rsync|dd|mkfs)\b/.test(lower)) return 'filesystem';
  return 'shell';
}

function hasShellControlOperators(command: string): boolean {
  return /(?:&&|\|\||;|\||>|>>|\$\(|`)/.test(command);
}

interface RiskRule {
  pattern: RegExp;
  level: CommandRiskLevel;
  reasonEn: string;
  reasonKo: string;
  sideEffectEn: string;
  sideEffectKo: string;
}

const RISK_RULES: RiskRule[] = [
  // Critical
  {
    pattern: /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(?:\/|~|\$HOME|\*)(?:\s|$)/i,
    level: 'critical',
    reasonEn: 'Detected recursive force-delete targeting root or home directory.',
    reasonKo: '루트 또는 홈 디렉토리 재귀 강제 삭제 패턴이 감지되었습니다.',
    sideEffectEn: 'Irreversible deletion of system or user files',
    sideEffectKo: '복구 불가능한 시스템·사용자 파일 대량 삭제',
  },
  {
    pattern: /\b(?:DROP\s+(?:DATABASE|SCHEMA|TABLE)|TRUNCATE\s+TABLE)\b/i,
    level: 'critical',
    reasonEn: 'Contains SQL that drops or truncates a database, schema, or table.',
    reasonKo: '데이터베이스 스키마 또는 테이블 전체 삭제 SQL이 포함되어 있습니다.',
    sideEffectEn: 'Permanent loss of target tables or database',
    sideEffectKo: '대상 테이블·데이터베이스 영구 손실',
  },
  {
    pattern: /\bterraform\s+destroy\b/i,
    level: 'critical',
    reasonEn: 'Destroys all Terraform-managed infrastructure.',
    reasonKo: 'Terraform 인프라 전체 삭제(destroy) 명령입니다.',
    sideEffectEn: 'Bulk deletion of managed cloud resources',
    sideEffectKo: '관리 중인 클라우드 인프라 리소스 일괄 삭제',
  },
  {
    pattern: /\bkubectl\s+delete\s+(?:namespace|ns)\b/i,
    level: 'critical',
    reasonEn: 'Deletes an entire Kubernetes namespace.',
    reasonKo: 'Kubernetes 네임스페이스 전체 삭제 명령입니다.',
    sideEffectEn: 'Deletes all Pods, Services, and Secrets in the namespace',
    sideEffectKo: '네임스페이스 하위 모든 Pod·Service·Secret 삭제',
  },
  {
    pattern: /\bgit\s+push\b[^\n]*(?:--force(?!-with-lease)|-f\b)[^\n]*(?:\bmain\b|\bmaster\b)/i,
    level: 'critical',
    reasonEn: 'Force push targeting the default branch (main/master).',
    reasonKo: '기본 브랜치(main/master)에 대한 강제 푸시(force push)입니다.',
    sideEffectEn: 'Overwrites remote default branch commit history',
    sideEffectKo: '원격 기본 브랜치 커밋 히스토리 덮어쓰기',
  },
  {
    pattern: /\b(?:mkfs|dd\s+if=)\b/i,
    level: 'critical',
    reasonEn: 'Contains low-level disk or block device write command.',
    reasonKo: '디스크·블록 디바이스 저수준 쓰기 명령이 포함되어 있습니다.',
    sideEffectEn: 'Destroys target disk partitions and data',
    sideEffectKo: '대상 디스크 파티션 및 데이터 파괴',
  },

  // High
  {
    pattern: /\brm\s+-[a-z]*(?:r|f)[a-z]*\b/i,
    level: 'high',
    reasonEn: 'Contains recursive or force file deletion flags.',
    reasonKo: '파일·디렉토리 재귀 또는 강제 삭제 옵션이 포함되어 있습니다.',
    sideEffectEn: 'Permanent deletion bypassing trash',
    sideEffectKo: '지정 경로의 파일 영구 삭제 (휴지통 미경유)',
  },
  {
    pattern: /\bgit\s+(?:reset\s+--hard|clean\s+-[a-z]*f|push\b[^\n]*(?:--force|-f\b))/i,
    level: 'high',
    reasonEn: 'Destructive Git command that overwrites commit history or working tree.',
    reasonKo: '커밋 히스토리 또는 작업 트리를 덮어쓰는 파괴적 Git 명령입니다.',
    sideEffectEn: 'Loss of uncommitted changes or rewritten remote history',
    sideEffectKo: '로컬 미커밋 변경사항 손실 또는 원격 브랜치 히스토리 변경',
  },
  {
    pattern: /\bkubectl\s+(?:delete|drain|cordon|rollout\s+restart|apply)\b/i,
    level: 'high',
    reasonEn: 'Modifies Kubernetes cluster resource state.',
    reasonKo: 'Kubernetes 클러스터 리소스 상태를 변경하는 명령입니다.',
    sideEffectEn: 'Restarts, deletes, or updates running workloads',
    sideEffectKo: '실행 중인 워크로드 재시작·삭제 또는 스펙 변경',
  },
  {
    pattern: /\bterraform\s+apply\b/i,
    level: 'high',
    reasonEn: 'Applies infrastructure changes to the cloud environment.',
    reasonKo: '클라우드 인프라에 변경 계획을 실제 적용합니다.',
    sideEffectEn: 'Creates, updates, or replaces cloud resources (may affect billing)',
    sideEffectKo: '클라우드 리소스 생성·수정·교체 및 과금 변동 가능',
  },
  {
    pattern: /\bdocker\s+(?:system\s+prune|volume\s+rm|rm\s+-f|rmi\s+-f)\b/i,
    level: 'high',
    reasonEn: 'Force-removes Docker containers, volumes, or images.',
    reasonKo: 'Docker 컨테이너·볼륨·이미지를 강제 정리합니다.',
    sideEffectEn: 'Deletes stopped containers, unused images, or volume data',
    sideEffectKo: '중지된 컨테이너·미사용 이미지·볼륨 데이터 삭제',
  },
  {
    pattern: /\b(?:aws|gcloud|az)\b[^\n]*\b(?:delete|terminate|stop|revoke|destroy|purge|remove)\b/i,
    level: 'high',
    reasonEn: 'Stops, deletes, or revokes cloud resources or permissions.',
    reasonKo: '클라우드 리소스를 중지·삭제·권한 회수하는 명령입니다.',
    sideEffectEn: 'Interrupts running cloud services or deletes resources',
    sideEffectKo: '실행 중인 클라우드 서비스 중단 또는 리소스 삭제',
  },
  {
    pattern: /\b(?:DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b/i,
    level: 'high',
    reasonEn: 'Contains DML query that modifies or deletes database records.',
    reasonKo: '데이터베이스 레코드를 수정·삭제하는 DML 쿼리가 포함되어 있습니다.',
    sideEffectEn: 'Modifies or deletes database rows',
    sideEffectKo: '데이터베이스 행 변경 또는 삭제',
  },
  {
    pattern: /\bsudo\b/i,
    level: 'high',
    reasonEn: 'Runs command with elevated (root) privileges.',
    reasonKo: '관리자(root) 권한으로 명령을 실행합니다.',
    sideEffectEn: 'Can modify system-wide configuration or protected files',
    sideEffectKo: '시스템 전역 설정 또는 보호된 파일 변경 가능',
  },
  {
    pattern: /\bkill\s+-9\b/i,
    level: 'high',
    reasonEn: 'Force-kills a process (SIGKILL).',
    reasonKo: '프로세스를 강제 종료(SIGKILL)합니다.',
    sideEffectEn: 'Terminates process immediately without graceful shutdown',
    sideEffectKo: '정상 종료 절차 없이 프로세스 즉시 중단',
  },

  // Medium
  {
    pattern: /\b(?:npm|pnpm|yarn|bun|pip|brew)\s+(?:install|i|add|remove|uninstall|update|upgrade|publish)\b/i,
    level: 'medium',
    reasonEn: 'Modifies or publishes package dependencies.',
    reasonKo: '패키지 의존성을 변경하거나 배포하는 명령입니다.',
    sideEffectEn: 'Updates lockfile and installed packages',
    sideEffectKo: 'lockfile 및 설치된 패키지 목록 변경',
  },
  {
    pattern: /\bgit\s+(?:rebase|merge|cherry-pick|checkout|switch|branch\s+-[dD])\b/i,
    level: 'medium',
    reasonEn: 'Changes Git branch or working tree state.',
    reasonKo: 'Git 브랜치 또는 작업 트리 상태를 변경합니다.',
    sideEffectEn: 'Moves branch pointer or replaces working tree files',
    sideEffectKo: '브랜치 포인터 이동 또는 작업 디렉토리 파일 교체',
  },
  {
    pattern: /\b(?:chmod|chown|mv|cp|rsync|docker\s+compose\s+(?:up|down)|prisma\s+migrate)\b/i,
    level: 'medium',
    reasonEn: 'Changes file permissions, locations, or service state.',
    reasonKo: '파일 권한·위치 또는 서비스 상태를 변경합니다.',
    sideEffectEn: 'Modifies local filesystem or container state',
    sideEffectKo: '로컬 파일 시스템 또는 컨테이너 상태 변경',
  },
];

const READ_ONLY_PREFIX =
  /^(?:ls|ll|pwd|echo|cat|head|tail|wc|which|whoami|date|uname|env|printenv|git\s+(?:status|diff|log|branch(?:\s+-a)?|show)|kubectl\s+(?:get|describe|logs|config\s+current-context)|docker\s+(?:ps|images|logs|inspect)|aws\s+\S+\s+(?:describe|list|get)\S*|terraform\s+(?:plan|show|output|state\s+list))\b/i;

export function inferRollbackCommand(command: string): string | null {
  const trimmed = command.trim();

  const k8sRollout = trimmed.match(/\bkubectl\s+rollout\s+restart\s+([^\n]+)/i);
  if (k8sRollout?.[1]) {
    return `kubectl rollout undo ${k8sRollout[1].trim()}`;
  }

  const awsStop = trimmed.match(/\baws\s+ec2\s+stop-instances\s+([^\n]+)/i);
  if (awsStop?.[1]) {
    return `aws ec2 start-instances ${awsStop[1].trim()}`;
  }

  const awsAuthSg = trimmed.match(/\baws\s+ec2\s+authorize-security-group-ingress\s+([^\n]+)/i);
  if (awsAuthSg?.[1]) {
    return `aws ec2 revoke-security-group-ingress ${awsAuthSg[1].trim()}`;
  }

  if (/\bgit\s+reset\s+--hard\b/i.test(trimmed)) {
    return 'git reset --hard ORIG_HEAD  # 또는 git reflog로 이전 커밋 확인';
  }

  if (/\bdocker\s+compose\s+up\b/i.test(trimmed)) {
    return 'docker compose down';
  }

  return null;
}

export function analyzeCommand(command: string): CommandAnalysis {
  const trimmed = command.trim();
  const category = detectCategory(trimmed);
  const { masked, found: hasSecrets, executableInSecret } = maskSecretsInText(trimmed);
  const hasShellOperators = hasShellControlOperators(trimmed);

  let riskLevel: CommandRiskLevel = 'low';
  const reasons: string[] = [];
  const sideEffects: string[] = [];

  for (const rule of RISK_RULES) {
    if (rule.pattern.test(trimmed)) {
      riskLevel = maxRisk(riskLevel, rule.level);
      reasons.push(pick(rule.reasonEn, rule.reasonKo));
      sideEffects.push(pick(rule.sideEffectEn, rule.sideEffectKo));
    }
  }

  if (hasShellOperators) {
    riskLevel = maxRisk(riskLevel, 'medium');
    reasons.push(
      pick(
        'Contains pipes, redirection, or shell control operators (|, >, &&, ;, $()).',
        '파이프·리다이렉션 또는 복합 셸 연산자(|, >, &&, ;, $())가 포함되어 있습니다.',
      ),
    );
    sideEffects.push(
      pick(
        'Multiple commands may run chained together or overwrite files.',
        '여러 명령이 연쇄 실행되거나 파일 출력이 덮어쓰여질 수 있습니다.',
      ),
    );
  }

  if (executableInSecret) {
    riskLevel = 'critical';
    reasons.push(
      pick(
        'A secret-like value contains command substitution or shell operators. It is left unmasked so the approval screen shows what will actually run.',
        '시크릿처럼 보이는 변수 값 안에 명령 치환이나 셸 연산자가 있습니다. 승인 화면에서 실행 내용을 가리지 않도록 마스킹하지 않았습니다.',
      ),
    );
    sideEffects.push(
      pick(
        'Commands inside the variable value will also execute. Review the raw command carefully.',
        '변수 값 안의 명령이 함께 실행됩니다. 원문을 직접 확인하세요.',
      ),
    );
  }

  if (hasSecrets) {
    reasons.push(
      pick(
        'Contains sensitive token or key patterns that are masked in logs and UI output.',
        '명령어에 민감한 토큰·키 패턴이 포함되어 화면 및 로그에서 마스킹됩니다.',
      ),
    );
  }

  if (reasons.length === 0) {
    if (READ_ONLY_PREFIX.test(trimmed)) {
      riskLevel = 'low';
      reasons.push(pick('Detected as a read-only inspection command.', '읽기 전용 조회 명령으로 판별되었습니다.'));
      sideEffects.push(pick('No state changes (stdout only)', '상태 변경 없음 (표준 출력만 조회)'));
    } else {
      riskLevel = 'medium';
      reasons.push(
        pick(
          'User confirmation is required before running a general shell command.',
          '일반 셸 명령어 실행 전 사용자 확인이 필요합니다.',
        ),
      );
      sideEffects.push(
        pick(
          'May modify the working directory or external resources.',
          '작업 디렉토리 또는 외부 리소스 상태가 변경될 수 있습니다.',
        ),
      );
    }
  }

  return {
    category,
    riskLevel,
    reasons,
    sideEffects,
    inferredRollback: inferRollbackCommand(trimmed),
    hasShellOperators,
    hasSecrets,
    maskedCommand: masked,
  };
}
