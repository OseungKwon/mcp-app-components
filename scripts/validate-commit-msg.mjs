#!/usr/bin/env node
/**
 * validate-commit-msg.mjs — 커밋 메시지 및 PR 제목 규칙 검사기 (외부 의존성 없음).
 *
 * 사용법:
 *   node scripts/validate-commit-msg.mjs --file <커밋 메시지 파일 경로>
 *   node scripts/validate-commit-msg.mjs --text "<PR 제목 또는 커밋 제목>"
 */
import fs from 'node:fs';

const ALLOWED_TYPES = ['feat', 'fix', 'design', 'refactor', 'perf', 'test', 'chore'];
const SUBJECT_RE = new RegExp(`^(${ALLOWED_TYPES.join('|')})(\\([a-z0-9._/-]+\\))?: .+`);
const FORBIDDEN_TRAILER_RE = /^(Co-Authored-By|Signed-off-by|Reviewed-by|Acked-by):/im;
const GIT_AUTO_SUBJECT_RE = /^(Merge |Revert ")/;

function fail(reason, subject) {
  console.error(`\n[규칙 위반] ${reason}`);
  if (subject !== undefined) {
    console.error(`  입력값: ${subject}`);
  }
  console.error(`  허용 형식: <type>: <한국어 요약> (또는 <type>(scope): <요약>)`);
  console.error(`  허용 타입: ${ALLOWED_TYPES.join(', ')}`);
  console.error(`  예시: feat: 승인 화면 상단 요약 추가`);
  console.error(`  예시: fix(core): 터미널 카드 줄바꿈 오류 수정\n`);
  process.exit(1);
}

function validateSubject(subject) {
  const trimmed = subject.trim();
  if (!trimmed) {
    fail('제목이 비어 있습니다.', subject);
  }
  if (!SUBJECT_RE.test(trimmed)) {
    fail('제목 형식이 규칙에 맞지 않습니다.', trimmed);
  }
  if (trimmed.endsWith('.')) {
    fail('제목 끝에는 마침표(.)를 붙이지 않습니다.', trimmed);
  }
}

function main() {
  const args = process.argv.slice(2);
  const mode = args[0];
  const value = args[1];

  if (mode === '--text') {
    if (value === undefined) {
      console.error('사용법: node scripts/validate-commit-msg.mjs --text "<제목>"');
      process.exit(1);
    }
    const firstLine = value.split(/\r?\n/)[0] ?? '';
    validateSubject(firstLine);
    return;
  }

  if (mode === '--file') {
    if (!value) {
      console.error('사용법: node scripts/validate-commit-msg.mjs --file <경로>');
      process.exit(1);
    }
    const raw = fs.readFileSync(value, 'utf8');
    const cleaned = raw
      .split(/\r?\n/)
      .filter((line) => !line.startsWith('#'))
      .join('\n')
      .trim();

    if (!cleaned) {
      fail('커밋 메시지가 비어 있습니다.');
    }

    const firstLine = cleaned.split('\n')[0] ?? '';
    if (GIT_AUTO_SUBJECT_RE.test(firstLine)) {
      return;
    }

    validateSubject(firstLine);

    if (FORBIDDEN_TRAILER_RE.test(cleaned)) {
      const matched = cleaned.match(FORBIDDEN_TRAILER_RE)?.[0] ?? '트레일러';
      fail(`허용되지 않는 트레일러(${matched})가 포함되어 있습니다.`, firstLine);
    }
    return;
  }

  console.error('사용법: node scripts/validate-commit-msg.mjs (--file <경로> | --text "<제목>")');
  process.exit(1);
}

main();
