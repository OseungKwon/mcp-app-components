import fs from 'node:fs';
import tty from 'node:tty';
import type { OverlayDecision } from '@agent-ui/core-runtime/protocol';
import { ANSI } from './braille-chart.js';
import {
  renderOverlayFrame,
  type OverlaySessionItem,
  type OverlayViewState,
} from './renderer.js';

export type { OverlayDecision };

/**
 * 현재 터미널(/dev/tty)의 Alternate Screen Buffer 위에서
 * 키보드 인터랙티브 24-bit TrueColor TUI 오버레이를 실행하고 사용자 결정을 반환한다.
 */
export type NormalizedOverlayKey =
  | 'close'
  | 'tab'
  | 'up'
  | 'down'
  | 'pageUp'
  | 'pageDown'
  | 'enter'
  | 'cancel'
  | 'tab1'
  | 'tab2'
  | 'tab3'
  | 'unknown';

const MOUSE_TRACKING_ON = '\x1b[?1000h\x1b[?1006h';
const MOUSE_TRACKING_OFF = '\x1b[?1006l\x1b[?1000l';

/**
 * 일반 ANSI/raw 입력뿐 아니라 최신 터미널·CLI(agy, Claude Code 등)가 활성화하는
 * Kitty keyboard protocol (CSI u) 및 xterm modifyOtherKeys 시퀀스까지 모두 정규화한다.
 */
export function normalizeOverlayKey(raw: string): NormalizedOverlayKey {
  // Esc / Ctrl+C / q (일반 ANSI, Kitty CSI u press/repeat, xterm modifyOtherKeys 포함)
  if (
    raw === '\x03' ||
    raw === '\x1b' ||
    raw === '\x1b\x1b' ||
    raw === 'q' ||
    raw === 'Q' ||
    /^\x1b\[27(?:;1(?::[12])?)?u$/.test(raw) ||
    /^\x1b\[27;\d+;27~$/.test(raw) ||
    /^\x1b\[(?:99|67);5(?::[12])?u$/.test(raw) ||
    /^\x1b\[(?:113|81)(?:;1(?::[12])?)?u$/.test(raw)
  ) {
    return 'close';
  }

  // Tab
  if (raw === '\t' || /^\x1b\[9(?:;1(?::[12])?)?u$/.test(raw)) {
    return 'tab';
  }

  // 1 / 2 / 3
  if (raw === '1' || /^\x1b\[49(?:;1(?::[12])?)?u$/.test(raw)) return 'tab1';
  if (raw === '2' || /^\x1b\[50(?:;1(?::[12])?)?u$/.test(raw)) return 'tab2';
  if (raw === '3' || /^\x1b\[51(?:;1(?::[12])?)?u$/.test(raw)) return 'tab3';

  // SGR Mouse Wheel Up (64) / Down (65)
  if (/^\x1b\[<64;\d+;\d+[Mm]$/.test(raw)) return 'pageUp';
  if (/^\x1b\[<65;\d+;\d+[Mm]$/.test(raw)) return 'pageDown';

  // PageUp / PageDown
  if (raw === '\x1b[5~') return 'pageUp';
  if (raw === '\x1b[6~') return 'pageDown';

  // Up / k
  if (raw === '\x1b[A' || raw === '\x1bOA' || raw === '\x1b[1;1A' || raw === 'k' || /^\x1b\[107(?:;1(?::[12])?)?u$/.test(raw)) {
    return 'up';
  }

  // Down / j
  if (raw === '\x1b[B' || raw === '\x1bOB' || raw === '\x1b[1;1B' || raw === 'j' || /^\x1b\[106(?:;1(?::[12])?)?u$/.test(raw)) {
    return 'down';
  }

  // Enter
  if (raw === '\r' || raw === '\n' || /^\x1b\[13(?:;1(?::[12])?)?u$/.test(raw)) {
    return 'enter';
  }

  // c / C (cancel)
  if (raw === 'c' || raw === 'C' || /^\x1b\[(?:99|67)(?:;1(?::[12])?)?u$/.test(raw)) {
    return 'cancel';
  }

  return 'unknown';
}

export async function runInteractiveOverlay(
  initialSessions: OverlaySessionItem[],
  initialSelectedIndex = 0,
): Promise<OverlayDecision> {
  // /dev/tty를 직접 열면 부모/자식 stdio 파이프와 무관하게 현재 터미널을 제어할 수 있다.
  const ttyFd = fs.openSync('/dev/tty', 'r+');
  const input = new tty.ReadStream(ttyFd);
  const output = new tty.WriteStream(ttyFd);

  const state: OverlayViewState = {
    sessions: initialSessions,
    selectedSessionIndex: Math.min(Math.max(0, initialSelectedIndex), Math.max(0, initialSessions.length - 1)),
    activePane: 'center',
    centerTab: 1,
    scrollOffset: 0,
  };

  const render = () => {
    const cols = output.columns || process.stdout.columns || 120;
    const rows = output.rows || process.stdout.rows || 34;
    output.write(renderOverlayFrame(state, cols, rows));
  };

  return await new Promise<OverlayDecision>((resolve) => {
    let finished = false;

    const cleanup = (decision: OverlayDecision) => {
      if (finished) return;
      finished = true;
      output.off('resize', render);
      input.off('data', onData);
      try {
        if (input.isTTY) input.setRawMode(false);
      } catch {
        // ignore
      }
      output.write(`${MOUSE_TRACKING_OFF}${ANSI.cursorShow}${ANSI.altScreenOff}`);
      input.pause();
      try {
        fs.closeSync(ttyFd);
      } catch {
        // ignore
      }
      resolve(decision);
    };

    const onData = (buf: Buffer) => {
      const action = normalizeOverlayKey(buf.toString('utf-8'));
      const active = state.sessions[state.selectedSessionIndex];

      // Ctrl+C / Esc / q → 닫고 에이전트 프롬프트로 복귀
      if (action === 'close') {
        cleanup({ action: 'close' });
        return;
      }

      // Tab → 패인 전환
      if (action === 'tab') {
        state.activePane =
          state.activePane === 'left' ? 'center' : state.activePane === 'center' ? 'right' : 'left';
        state.scrollOffset = 0;
        render();
        return;
      }

      // 숫자 1, 2, 3 → 인스펙터 탭 전환
      if (action === 'tab1' || action === 'tab2' || action === 'tab3') {
        state.centerTab = Number(action.slice(3)) as 1 | 2 | 3;
        state.scrollOffset = 0;
        render();
        return;
      }

      // PageUp / PageDown / 마우스 휠 → 내부 컨텐츠 3줄 스크롤
      if (action === 'pageUp') {
        if (state.activePane === 'left') {
          state.selectedSessionIndex = Math.max(0, state.selectedSessionIndex - 1);
          state.scrollOffset = 0;
        } else {
          state.scrollOffset = Math.max(0, state.scrollOffset - 3);
        }
        render();
        return;
      }
      if (action === 'pageDown') {
        if (state.activePane === 'left') {
          state.selectedSessionIndex = Math.min(state.sessions.length - 1, state.selectedSessionIndex + 1);
          state.scrollOffset = 0;
        } else {
          state.scrollOffset += 3;
        }
        render();
        return;
      }

      // 화살표 위/아래 (또는 j/k)
      if (action === 'up') {
        if (state.activePane === 'left') {
          state.selectedSessionIndex = Math.max(0, state.selectedSessionIndex - 1);
          state.scrollOffset = 0;
        } else {
          state.scrollOffset = Math.max(0, state.scrollOffset - 1);
        }
        render();
        return;
      }
      if (action === 'down') {
        if (state.activePane === 'left') {
          state.selectedSessionIndex = Math.min(state.sessions.length - 1, state.selectedSessionIndex + 1);
          state.scrollOffset = 0;
        } else {
          state.scrollOffset += 1;
        }
        render();
        return;
      }

      // Enter → 승인 대기 계획이 있으면 즉시 승인
      if (action === 'enter') {
        if (active?.pendingPlan) {
          cleanup({
            action: 'approve',
            planId: active.pendingPlan.planId,
            planHash: active.pendingPlan.planHash,
          });
          return;
        }
        state.statusToast = '승인 대기 중인 계획이 없습니다 (Esc로 복귀)';
        render();
        return;
      }

      // c → 취소
      if (action === 'cancel') {
        if (active?.pendingPlan) {
          cleanup({
            action: 'cancel',
            planId: active.pendingPlan.planId,
            reason: '사용자가 TUI 오버레이에서 취소했습니다.',
          });
          return;
        }
      }
    };

    output.write(`${ANSI.altScreenOn}${ANSI.cursorHide}${ANSI.clearHome}${MOUSE_TRACKING_ON}`);
    if (input.isTTY) input.setRawMode(true);
    input.resume();
    input.on('data', onData);
    output.on('resize', render);
    render();
  });
}
