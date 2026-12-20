#!/usr/bin/env python3
"""
초경량 PTY 프록시 (표준 라이브러리 전용)
- 자식 CLI(claude / codex / gemini 등)를 실제 PTY 안에서 실행한다.
- SIGUSR1 수신 시 TTY 포워딩을 일시 정지(오버레이가 /dev/tty 점유).
- SIGUSR2 수신 시 TTY 포워딩을 재개하고 SIGWINCH를 전달해 화면을 깔끔히 복원한다.
"""
import errno
import fcntl
import os
import pty
import select
import signal
import struct
import sys
import termios
import tty

paused = False
master_fd = -1
child_pid = -1
stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
saved_attrs = None


def sync_winsize():
    if master_fd < 0:
        return
    try:
        packed = fcntl.ioctl(stdin_fd, termios.TIOCGWINSZ, b"\x00" * 8)
        fcntl.ioctl(master_fd, termios.TIOCSWINSZ, packed)
        if child_pid > 0:
            os.kill(child_pid, signal.SIGWINCH)
    except OSError:
        pass


def on_winch(_signum, _frame):
    if not paused:
        sync_winsize()


def on_pause(_signum, _frame):
    global paused
    # termios를 여기서 복원하면 overlay-controller의 setRawMode(true)와 경합해
    # 터미널이 canonical 모드로 되돌아가 Esc/화살표 입력이 먹통이 될 수 있다.
    # 포워딩만 일시 정지하고 TTY 제어는 overlay-controller에 위임한다.
    paused = True


def on_resume(_signum, _frame):
    global paused
    paused = False
    if saved_attrs is not None:
        try:
            tty.setraw(stdin_fd)
        except OSError:
            pass
    sync_winsize()


def main():
    global master_fd, child_pid, saved_attrs
    if len(sys.argv) < 2:
        sys.stderr.write("Usage: pty-host.py <command> [args...]\n")
        sys.exit(2)

    cmd = sys.argv[1:]
    is_tty = os.isatty(stdin_fd)
    if is_tty:
        saved_attrs = termios.tcgetattr(stdin_fd)

    child_pid, master_fd = pty.fork()
    if child_pid == 0:
        os.execvp(cmd[0], cmd)
        os._exit(127)

    signal.signal(signal.SIGWINCH, on_winch)
    signal.signal(signal.SIGUSR1, on_pause)
    signal.signal(signal.SIGUSR2, on_resume)

    if is_tty:
        sync_winsize()
        tty.setraw(stdin_fd)

    try:
        while True:
            if paused:
                try:
                    signal.pause()
                except InterruptedError:
                    pass
                continue

            rfds = [master_fd]
            if is_tty:
                rfds.append(stdin_fd)
            try:
                ready, _, _ = select.select(rfds, [], [], 0.1)
            except (InterruptedError, OSError):
                continue

            if master_fd in ready:
                try:
                    data = os.read(master_fd, 4096)
                    if not data:
                        break
                    os.write(stdout_fd, data)
                except OSError as e:
                    if e.errno in (errno.EIO, errno.EBADF):
                        break

            if is_tty and stdin_fd in ready and not paused:
                try:
                    data = os.read(stdin_fd, 4096)
                    if not data:
                        break
                    os.write(master_fd, data)
                except OSError:
                    break
    finally:
        if saved_attrs is not None:
            try:
                termios.tcsetattr(stdin_fd, termios.TCSADRAIN, saved_attrs)
            except OSError:
                pass
        try:
            _, status = os.waitpid(child_pid, 0)
            code = os.waitstatus_to_exitcode(status)
        except ChildProcessError:
            code = 0
        sys.exit(code)


if __name__ == "__main__":
    main()
