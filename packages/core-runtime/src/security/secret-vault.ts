import crypto from 'node:crypto';
import type { RedactedSecret, SecretVaultHandle } from '../types.js';

interface StoredSecret {
  refId: string;
  key: string;
  value: string;
  scopeOrigin?: string;
  createdAt: number;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 30 * 60 * 1000; // 30분
const DEFAULT_MAX_PER_SESSION = 200;
const DEFAULT_MAX_SESSIONS = 100;

/**
 * 인메모리 시크릿 볼트 (TTL + Origin 바인딩)
 * 보장 범위 (설계서 v2.2 §4.3):
 * - 응답 시크릿(Set-Cookie 등)의 모델 비노출 격리
 * - UI 재실행 시 타 도메인/다운그레이드(https→http) 유출 차단
 * - 클립보드/요약/세션 조회 도구로의 재노출 방지
 * (단, 사용자가 채팅에 직접 입력한 시크릿은 LLM 컨텍스트 진입 전 차단 불가)
 */
export class SecretVault {
  private readonly sessions = new Map<string, Map<string, StoredSecret>>();

  constructor(
    private readonly ttlMs: number = DEFAULT_TTL_MS,
    private readonly maxPerSession: number = DEFAULT_MAX_PER_SESSION,
    private readonly now: () => number = () => Date.now(),
    private readonly maxSessions: number = DEFAULT_MAX_SESSIONS,
  ) {}

  forSession(sessionId: string): SecretVaultHandle {
    const getBucket = (createIfMissing: boolean): Map<string, StoredSecret> | undefined => {
      let bucket = this.sessions.get(sessionId);
      if (bucket) {
        this.pruneBucket(sessionId, bucket);
        if (!this.sessions.has(sessionId)) {
          bucket = undefined;
        }
      }
      if (!bucket && createIfMissing) {
        this.pruneEmptySessions();
        if (this.sessions.size >= this.maxSessions) {
          const oldestSessionId = this.sessions.keys().next().value;
          if (oldestSessionId) this.sessions.delete(oldestSessionId);
        }
        bucket = new Map();
        this.sessions.set(sessionId, bucket);
      } else if (bucket) {
        // LRU touch
        this.sessions.delete(sessionId);
        this.sessions.set(sessionId, bucket);
      }
      return bucket;
    };

    return {
      store: (secret: RedactedSecret): string => {
        const bucket = getBucket(true)!;
        if (bucket.size >= this.maxPerSession) {
          const oldestKey = bucket.keys().next().value;
          if (oldestKey) bucket.delete(oldestKey);
        }
        const refId = `SECRET_REF_${crypto.randomBytes(6).toString('hex')}`;
        const t = this.now();
        const normalizedOrigin = secret.scopeOrigin
          ? toStrictOrigin(secret.scopeOrigin)
          : undefined;
        bucket.set(refId, {
          refId,
          key: secret.key,
          value: secret.value,
          scopeOrigin: normalizedOrigin,
          createdAt: t,
          expiresAt: t + this.ttlMs,
        });
        return refId;
      },

      resolve: (refId: string, requestOrigin?: string): string | null => {
        const bucket = getBucket(false);
        if (!bucket) return null;
        const entry = bucket.get(refId);
        if (!entry) return null;

        if (entry.scopeOrigin) {
          if (!requestOrigin) return null;
          const strictReqOrigin = toStrictOrigin(requestOrigin);
          if (!strictReqOrigin || strictReqOrigin !== entry.scopeOrigin) {
            // Origin 불일치(스킴 다운그레이드 포함) → 즉시 폐기하여 유출 차단
            bucket.delete(refId);
            if (bucket.size === 0) this.sessions.delete(sessionId);
            return null;
          }
        }
        return entry.value;
      },

      maskText: (text: string): string => {
        if (!text) return text;
        const bucket = getBucket(false);
        if (!bucket) return text;
        let masked = text;
        for (const entry of bucket.values()) {
          if (entry.value.length >= 4) {
            masked = masked.split(entry.value).join(`{{${entry.refId}}}`);
          }
        }
        return masked;
      },

      listMaskedKeys: (): string[] => {
        const bucket = getBucket(false);
        if (!bucket) return [];
        return Array.from(bucket.values()).map((e) => e.key);
      },

      revokeByOriginMismatch: (newOrigin: string): string[] => {
        const bucket = getBucket(false);
        if (!bucket) return [];
        const strictNew = toStrictOrigin(newOrigin);
        const revoked: string[] = [];
        for (const [refId, entry] of bucket.entries()) {
          if (entry.scopeOrigin && entry.scopeOrigin !== strictNew) {
            bucket.delete(refId);
            revoked.push(entry.key);
          }
        }
        if (bucket.size === 0) this.sessions.delete(sessionId);
        return revoked;
      },
    };
  }

  deleteSession(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  get activeSessionCount(): number {
    this.pruneEmptySessions();
    return this.sessions.size;
  }

  private pruneBucket(sessionId: string, bucket: Map<string, StoredSecret>): void {
    const t = this.now();
    for (const [refId, entry] of bucket.entries()) {
      if (entry.expiresAt <= t) {
        bucket.delete(refId);
      }
    }
    if (bucket.size === 0) {
      this.sessions.delete(sessionId);
    }
  }

  private pruneEmptySessions(): void {
    for (const [sid, bucket] of Array.from(this.sessions.entries())) {
      this.pruneBucket(sid, bucket);
    }
  }
}

export function toStrictOrigin(rawUrlOrOrigin: string): string | undefined {
  try {
    const u = new URL(rawUrlOrOrigin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    return u.origin;
  } catch {
    return undefined;
  }
}

export const SENSITIVE_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-access-token',
]);

export const SENSITIVE_QUERY_PARAM_NAMES = new Set([
  'token',
  'api_key',
  'apikey',
  'secret',
  'access_token',
  'auth',
  'key',
  'password',
]);
