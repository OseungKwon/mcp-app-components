import type { RecordedUiAction } from './protocol.js';

export interface SessionSnapshot {
  componentId: string;
  sessionId: string;
  status: 'pending_approval' | 'completed' | 'cancelled' | 'error';
  summary: unknown;
  /** 마스킹이 완료된 UI 페이로드만 저장 */
  uiPayload?: unknown;
  pendingPlanId?: string;
  /** UI에서 submit_ui_action으로 제출된 최신 사용자 선택/입력 액션 */
  lastAction?: RecordedUiAction;
  updatedAt: number;
  expiresAt: number;
}

const DEFAULT_SESSION_TTL_MS = 30 * 60 * 1000; // 30분 (설계서 v2.2 §3.7)
const DEFAULT_MAX_SESSIONS = 100;

/**
 * (componentId, sessionId) 복합키 기반 LRU 세션 스냅샷 저장소.
 * UI/TUI에서 수정·재실행한 최종 상태를 get_ui_session_state 도구로 에이전트에 역동기화한다.
 */
export class SessionStore {
  private readonly entries = new Map<string, SessionSnapshot>();

  constructor(
    private readonly ttlMs: number = DEFAULT_SESSION_TTL_MS,
    private readonly maxSessions: number = DEFAULT_MAX_SESSIONS,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private makeKey(componentId: string, sessionId: string): string {
    return `${componentId}::${sessionId}`;
  }

  save(snapshot: Omit<SessionSnapshot, 'updatedAt' | 'expiresAt'>): SessionSnapshot {
    this.prune();
    const key = this.makeKey(snapshot.componentId, snapshot.sessionId);
    if (this.entries.has(key)) {
      this.entries.delete(key); // LRU 순서 갱신
    } else if (this.entries.size >= this.maxSessions) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey) this.entries.delete(oldestKey);
    }

    const t = this.now();
    const stored: SessionSnapshot = {
      ...snapshot,
      updatedAt: t,
      expiresAt: t + this.ttlMs,
    };
    this.entries.set(key, stored);
    return stored;
  }

  get(componentId: string, sessionId: string): SessionSnapshot | undefined {
    const key = this.makeKey(componentId, sessionId);
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    // LRU touch
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry;
  }

  listLatest(limit = 10): SessionSnapshot[] {
    this.prune();
    return Array.from(this.entries.values())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
  }

  private prune(): void {
    const t = this.now();
    for (const [k, v] of this.entries.entries()) {
      if (v.expiresAt <= t) this.entries.delete(k);
    }
  }
}
