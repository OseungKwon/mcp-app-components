import { pick } from '../i18n.js';
import type { ApprovalReviewCard, Provenance, RiskSummary, UiBlock, UiDocument } from '../protocol.js';

const RULE_WIDTH = 66;

function getProvenanceLabel(provenance?: Provenance): string {
  switch (provenance) {
    case 'verified':
      return pick('Verified', '검증됨');
    case 'derived':
      return pick('Derived', '규칙 도출');
    case 'estimated':
      return pick('Estimated', '추정치');
    default:
      return pick('Unavailable', '확인 불가');
  }
}

const RISK_LABELS: Record<RiskSummary['level'], string> = {
  critical: 'CRITICAL',
  high: 'HIGH',
  medium: 'MEDIUM',
  low: 'LOW',
};

export interface TerminalCardSection {
  title: string;
  badge?: string;
  lines: string[];
}

export interface TerminalCardSpec {
  header: string;
  meta?: Array<{ label: string; value: string }>;
  sections: TerminalCardSection[];
  footer?: string[];
}

export function formatProvenanceBadge(provenance?: Provenance, sourceLabel?: string): string {
  const label = getProvenanceLabel(provenance);
  return sourceLabel ? `[${label} · ${sourceLabel}]` : `[${label}]`;
}

export function formatRiskBadge(level: RiskSummary['level']): string {
  return `[${RISK_LABELS[level]}]`;
}

/**
 * 시각 폭(CJK 2칸, ASCII 1칸)을 근사 계산하여 구분선 길이를 맞춘다.
 * 오른쪽 세로 테두리를 닫지 않는 open-right 카드 스타일을 사용하여
 * 한글/영문/이모지가 섞여도 어떤 터미널·Markdown 뷰어에서도 정렬이 깨지지 않는다.
 */
function approxDisplayWidth(str: string): number {
  let width = 0;
  for (const ch of str) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x1100 && code <= 0x11ff) ||
      (code >= 0x3000 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff01 && code <= 0xff60) ||
      code >= 0x1f300
    ) {
      width += 2;
    } else {
      width += 1;
    }
  }
  return width;
}

function makeDivider(prefix: '╭─' | '├─', title: string): string {
  const label = ` ${title} `;
  const fillCount = Math.max(4, RULE_WIDTH - approxDisplayWidth(label) - 2);
  return `${prefix}${label}${'─'.repeat(fillCount)}`;
}

function stripAnsi(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input.replace(/\u001b\[[0-9;]*[a-zA-Z]/g, '');
}

export function renderTerminalCard(spec: TerminalCardSpec): string {
  const out: string[] = [];
  out.push(makeDivider('╭─', stripAnsi(spec.header)));

  if (spec.meta && spec.meta.length > 0) {
    for (const item of spec.meta) {
      out.push(`│ ${stripAnsi(item.label)}: ${stripAnsi(item.value)}`);
    }
  }

  for (const section of spec.sections) {
    if (section.lines.length === 0) continue;
    const sectionHeader = section.badge ? `${section.title} ${section.badge}` : section.title;
    out.push(makeDivider('├─', stripAnsi(sectionHeader)));
    for (const rawLine of section.lines) {
      for (const subLine of stripAnsi(rawLine).split('\n')) {
        out.push(`│ ${subLine}`);
      }
    }
  }

  if (spec.footer && spec.footer.length > 0) {
    out.push(`├─${'─'.repeat(RULE_WIDTH - 2)}`);
    for (const line of spec.footer) {
      out.push(`│ ${stripAnsi(line)}`);
    }
  }

  out.push(`╰${'─'.repeat(RULE_WIDTH - 1)}`);
  return out.join('\n');
}

export interface ApprovalTerminalCardParams {
  title: string;
  planId: string;
  planHash: string;
  expiresAt: string;
  reviewCard: ApprovalReviewCard;
}

export function formatApprovalTerminalCard(params: ApprovalTerminalCardParams): string {
  const { title, planId, planHash, expiresAt, reviewCard } = params;
  const shortHash = planHash.length > 24 ? `${planHash.slice(0, 24)}…` : planHash;

  const sections: TerminalCardSection[] = [];

  if (reviewCard.summary) {
    const { explanation, check } = reviewCard.summary;
    if (check.status === 'mismatch') {
      sections.push({
        title: pick('⚠️ Action required', '⚠️ 확인 필요'),
        lines: [
          pick(
            'AI explanation differs from the actual code. Review carefully before approving.',
            'AI 설명과 실제 코드가 달라요. 승인하기 전에 꼭 확인해 주세요.',
          ),
        ],
      });
    }
    sections.push({
      title: pick('AI explanation', 'AI 설명'),
      badge: pick('[written by agent]', '[에이전트가 쓴 글]'),
      lines: [explanation ?? pick('(none)', '(없음)')],
    });
    sections.push({
      title: pick('Server check', '서버 확인'),
      badge:
        check.status === 'match'
          ? pick('[✓ Matches AI explanation]', '[✓ AI 설명과 같아요]')
          : check.status === 'mismatch'
            ? pick('[✗ Differs from AI explanation]', '[✗ AI 설명과 달라요]')
            : undefined,
      lines: [check.text],
    });
  }

  if (reviewCard.risk.reasons.length > 0) {
    sections.push({
      title: pick('Risk reasons', '위험 사유'),
      lines: reviewCard.risk.reasons.map((r) => `• ${r}`),
    });
  }

  if (reviewCard.sideEffects.value.length > 0) {
    sections.push({
      title: pick('Side effects', '사이드이펙트'),
      badge: formatProvenanceBadge(reviewCard.sideEffects.provenance, reviewCard.sideEffects.sourceLabel),
      lines: reviewCard.sideEffects.value.map((effect) => `• ${effect}`),
    });
  }

  if (reviewCard.rollback) {
    sections.push({
      title: pick('Rollback command', '롤백 명령'),
      badge: formatProvenanceBadge(reviewCard.rollback.provenance, reviewCard.rollback.sourceLabel),
      lines: [reviewCard.rollback.value ? `$ ${reviewCard.rollback.value}` : `• ${pick('No automatic rollback', '자동 롤백 불가')}`],
    });
  }

  sections.push({
    title: pick('Command', '원문 명령'),
    lines: reviewCard.commandPreview.split('\n').map((l, idx) => (idx === 0 ? `$ ${l}` : `  ${l}`)),
  });

  if (reviewCard.diff?.value) {
    sections.push({
      title: pick('Diff preview', '변경 미리보기 (Diff)'),
      badge: formatProvenanceBadge(reviewCard.diff.provenance, reviewCard.diff.sourceLabel),
      lines: reviewCard.diff.value.split('\n'),
    });
  }

  if (reviewCard.costEstimate) {
    sections.push({
      title: pick('Estimated cost', '예상 비용'),
      badge: formatProvenanceBadge(reviewCard.costEstimate.provenance, reviewCard.costEstimate.sourceLabel),
      lines: [`• ${reviewCard.costEstimate.value ?? pick('Unavailable', '산출 불가')}`],
    });
  }

  if (reviewCard.details && reviewCard.details.length > 0) {
    sections.push(...uiBlocksToSections(reviewCard.details));
  }

  return renderTerminalCard({
    header: `${formatRiskBadge(reviewCard.risk.level)} ${reviewCard.summary?.headline ?? title} · ${pick('Approval pending', '사용자 승인 대기')}`,
    meta: [
      { label: pick('Plan ID', '계획 ID'), value: planId },
      { label: pick('Verification hash', '검증 해시'), value: shortHash },
      { label: pick('Expires', '만료 시각'), value: expiresAt },
    ],
    sections,
  });
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const shortenHome = (text: string) => {
  const home = process.env.HOME;
  return home && home.length > 1 ? text.split(home).join('~') : text;
};

/**
 * 승인 프롬프트 맨 위에 올 3줄 요약.
 * 승인 화면은 호스트마다 앞부분만 보여 주고 나머지를 접는다 (Claude Code 2.1.353은 창 크기와 상관없이 앞 3줄).
 * 특정 호스트의 줄 수에 맞추지 않고, 어디서 잘려도 앞에서부터 「무엇을 왜 하는지 → 판단 근거 → 실행 원문」 순서가 되게 한다.
 */
export function formatApprovalHeadline(params: Pick<ApprovalTerminalCardParams, 'title' | 'reviewCard'>): string[] {
  const { title, reviewCard } = params;
  const preview = reviewCard.commandPreview.split('\n').map((l) => l.trim()).filter(Boolean);
  const summary = reviewCard.summary;
  if (summary) {
    // 쉬운 말 요약이 있으면 첫 3줄을 「무엇인지 · 서버 확인 · 실행 내용」으로 쓴다 (Claude Code는 3줄만 보여 준다)
    const first = summary.explanation?.split(/(?<=[.!?。]|요\.?)\s+/)[0] ?? pick('No AI explanation', 'AI 설명 없음');
    const check =
      summary.check.status === 'mismatch'
        ? pick(
            `⚠️ AI explanation differs from actual code — Server check: ${summary.check.text}`,
            `⚠️ AI 설명과 실제 코드가 달라요 — 서버 확인: ${summary.check.text}`,
          )
        : pick(
            `Server check: ${summary.check.text}${summary.check.status === 'match' ? ' ✓ Matches AI explanation' : ''}`,
            `서버 확인: ${summary.check.text}${summary.check.status === 'match' ? ' ✓ AI 설명과 같아요' : ''}`,
          );
    return [
      clip(shortenHome(`${formatRiskBadge(reviewCard.risk.level)} ${summary.headline ?? title} — ${first}`), 150),
      clip(shortenHome(check), 150),
      clip(shortenHome(`${pick('Run', '실행')}: ${preview.join(' · ')}`), 120),
    ];
  }
  return [
    clip(shortenHome(`${formatRiskBadge(reviewCard.risk.level)} ${title} — ${pick('Run', '실행')}: ${preview.join(' · ')}`), 150),
    clip(shortenHome(`${pick('Risk', '위험')}: ${reviewCard.risk.reasons.join(' / ') || pick('none', '없음')}`), 150),
    clip(shortenHome(`${pick('Changes', '변경')}: ${reviewCard.sideEffects.value.join(', ') || pick('none', '없음')}`), 120),
  ];
}

export function formatElicitationPrompt(params: ApprovalTerminalCardParams): string {
  const { planId, expiresAt, reviewCard } = params;
  const lines: string[] = [...formatApprovalHeadline(params), ''];

  // 머리 3줄 다음에도 판단에 필요한 것(왜 하는지 · 바뀌는 것 · 되돌리는 법)을 긴 명령 원문보다 먼저 둔다.
  // 쉬운 말 요약이 있으면 머리 3줄에 「변경」 줄이 없으므로 여기서 보여 준다.
  if (reviewCard.summary) {
    const { explanation, check } = reviewCard.summary;
    const firstSentence = explanation?.split(/(?<=[.!?。]|요\.?)\s+/)[0] ?? '';
    if (explanation && explanation !== firstSentence) {
      lines.push(`${pick('AI explanation', 'AI 설명')}: ${shortenHome(explanation)}`);
    }
    if (check.status === 'mismatch') {
      lines.push(
        pick(
          `Action required: AI explanation differs from actual code (${shortenHome(check.text)})`,
          `확인 필요: AI 설명과 실제 코드가 달라요 (${shortenHome(check.text)})`,
        ),
      );
    }
  }
  if (reviewCard.summary && reviewCard.sideEffects.value.length > 0) {
    lines.push(`${pick('Changes', '변경')}:`);
    lines.push(...reviewCard.sideEffects.value.map((effect) => `  • ${shortenHome(effect)}`));
  }
  if (reviewCard.rollback) {
    lines.push(
      `${pick('Rollback', '롤백')}: ${reviewCard.rollback.value ? shortenHome(reviewCard.rollback.value) : pick('No automatic rollback', '자동 롤백 불가')}`,
    );
  }
  if (reviewCard.summary || reviewCard.rollback) {
    lines.push('');
  }

  // 명령 원문 (들여쓰기만 사용해 호스트 팝업의 박스선과 겹치지 않게 한다)
  const cmdLines = shortenHome(reviewCard.commandPreview).split('\n');
  lines.push(...cmdLines.map((l, idx) => (idx === 0 ? `  $ ${l}` : `    ${l}`)));
  lines.push('');

  if (reviewCard.diff?.value) {
    lines.push('Diff:');
    lines.push(...reviewCard.diff.value.split('\n').map((l) => `  ${l}`));
  }

  if (reviewCard.costEstimate) {
    lines.push(`${pick('Estimated cost', '예상 비용')}: ${reviewCard.costEstimate.value ?? pick('Unavailable', '산출 불가')}`);
  }

  if (reviewCard.details && reviewCard.details.length > 0) {
    for (const sec of uiBlocksToSections(reviewCard.details)) {
      if (sec.lines.length === 0) continue;
      lines.push(`${sec.title}:`);
      for (const raw of sec.lines) {
        for (const sub of stripAnsi(raw).split('\n')) {
          lines.push(`  ${sub}`);
        }
      }
    }
  }

  const expiry = expiresAt.length >= 16 ? `${expiresAt.slice(11, 16)} UTC` : expiresAt;
  lines.push('');
  lines.push(
    pick(
      `${planId} · Expires ${expiry} · Approving runs once`,
      `${planId} · 만료 ${expiry} · 승인 시 1회 실행`,
    ),
  );

  return lines.join('\n');
}

const SPARK_CHARS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];

function renderAsciiSparkline(values: number[]): string {
  if (values.length === 0) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  return values
    .map((v) => {
      const idx = Math.min(SPARK_CHARS.length - 1, Math.max(0, Math.round(((v - min) / range) * (SPARK_CHARS.length - 1))));
      return SPARK_CHARS[idx];
    })
    .join('');
}

const BRAILLE_BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
] as const;

function renderBrailleChart(
  values: number[],
  options: { cols?: number; rows?: number; unit?: string } = {},
): string {
  const cols = options.cols ?? 36;
  const rows = options.rows ?? 4;
  const unit = options.unit ?? '';
  const w = cols * 2;
  const h = rows * 4;
  const grid = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);

  const setDot = (px: number, py: number) => {
    if (px < 0 || px >= w || py < 0 || py >= h) return;
    const cx = Math.floor(px / 2);
    const cy = Math.floor(py / 4);
    grid[cy]![cx]! |= BRAILLE_BITS[py % 4]![px % 2]!;
  };

  const plotLine = (x0: number, y0: number, x1: number, y1: number) => {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= steps; i++) {
      const px = Math.round(x0 + ((x1 - x0) * i) / steps);
      const py = Math.round(y0 + ((y1 - y0) * i) / steps);
      setDot(px, py);
    }
  };

  const pts = values.map((v, i) => ({
    x: Math.round((i / Math.max(1, values.length - 1)) * (w - 1)),
    y: Math.round((1 - (v - min) / span) * (h - 1)),
  }));
  for (let i = 1; i < pts.length; i++) {
    plotLine(pts[i - 1]!.x, pts[i - 1]!.y, pts[i]!.x, pts[i]!.y);
  }

  const maxLabel = `${max}${unit}`;
  const midLabel = `${Math.round((max + min) / 2)}${unit}`;
  const minLabel = `${min}${unit}`;
  const labelW = Math.max(maxLabel.length, midLabel.length, minLabel.length);
  const lines = grid.map((row, r) => {
    const label =
      r === 0
        ? maxLabel.padStart(labelW)
        : r === rows - 1
          ? minLabel.padStart(labelW)
          : r === Math.floor(rows / 2)
            ? midLabel.padStart(labelW)
            : ' '.repeat(labelW);
    const dots = row.map((bits) => String.fromCharCode(0x2800 + bits)).join('');
    return `${label} │ ${dots}`;
  });
  lines.push(`${' '.repeat(labelW)} └${'─'.repeat(cols + 1)}`);
  return lines.join('\n');
}

function formatStatusTag(status?: UiDocument['status']): string {
  switch (status) {
    case 'ok':
      return '[OK]';
    case 'warn':
      return '[WARN]';
    case 'error':
      return '[ERROR]';
    default:
      return '[INFO]';
  }
}

function formatStatusSymbol(status?: UiDocument['status']): string {
  switch (status) {
    case 'ok':
      return '●';
    case 'warn':
      return '▲';
    case 'error':
      return '✗';
    default:
      return '○';
  }
}

function escapeMdCell(text: string): string {
  return stripAnsi(text).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

function uiBlocksToSections(blocks: UiBlock[]): TerminalCardSection[] {
  const sections: TerminalCardSection[] = [];

  for (const block of blocks) {
    switch (block.type) {
      case 'chart': {
        const unit = block.unit ? ` ${block.unit}` : '';
        const lines = block.series.map((s) => {
          const min = Math.min(...s.values);
          const max = Math.max(...s.values);
          const last = s.values[s.values.length - 1] ?? 0;
          const spark = renderAsciiSparkline(s.values);
          return `${s.label}: ${spark}  (last=${last}${unit}, min=${min}, max=${max})`;
        });
        sections.push({
          title: block.title,
          badge: block.unit ? `[${block.unit}]` : '[chart]',
          lines,
        });
        break;
      }
      case 'kv': {
        const lines = block.items.map((item) => {
          const val = item.masked ? '••••••••' : item.value;
          const prefix =
            item.tone === 'error'
              ? '✖ '
              : item.tone === 'warn'
                ? '▲ '
                : item.tone === 'ok'
                  ? '✔ '
                  : '';
          return `${prefix}${item.key}: ${val}`;
        });
        sections.push({
          title: block.title ?? '항목',
          lines,
        });
        break;
      }
      case 'table': {
        const widths = block.columns.map((col, ci) =>
          Math.max(
            approxDisplayWidth(col),
            ...block.rows.map((r) => approxDisplayWidth(r[ci] ?? '')),
          ),
        );
        const padCell = (text: string, target: number) => {
          const diff = Math.max(0, target - approxDisplayWidth(text));
          return `${text}${' '.repeat(diff)}`;
        };
        const headerLine = block.columns.map((c, i) => padCell(c, widths[i]!)).join('  │  ');
        const sepLine = widths.map((w) => '─'.repeat(w)).join('──┼──');
        const rowLines = block.rows.map((r) =>
          block.columns.map((_, i) => padCell(r[i] ?? '', widths[i]!)).join('  │  '),
        );
        sections.push({
          title: block.title ?? '표',
          badge: `[${block.rows.length} rows]`,
          lines: [headerLine, sepLine, ...rowLines],
        });
        break;
      }
      case 'code': {
        sections.push({
          title: block.title ?? '코드 / 로그',
          badge: block.language ? `[${block.language}]` : undefined,
          lines: block.content.split('\n').slice(0, 40),
        });
        break;
      }
      case 'diff': {
        sections.push({
          title: block.title ?? '변경 사항 (Diff)',
          lines: block.lines,
        });
        break;
      }
      case 'callout': {
        sections.push({
          title: block.title ?? '안내',
          badge: formatStatusTag(block.tone),
          lines: block.body.split('\n'),
        });
        break;
      }
      case 'actions': {
        sections.push({
          title: block.title ?? '실행 가능 액션',
          badge: `[${block.buttons.length} actions]`,
          lines: block.buttons.map((b) => `• [${b.label}] (actionId: ${b.id})`),
        });
        break;
      }
      case 'form': {
        const fieldLines = block.fields.map((f) => {
          const req = f.required ? '*' : '';
          const kind = f.kind ?? 'text';
          const def = f.defaultValue ? ` = ${f.defaultValue}` : '';
          const opts = f.options && f.options.length > 0 ? ` [${f.options.join(' | ')}]` : '';
          return `• ${f.label}${req} (${f.name}: ${kind})${def}${opts}`;
        });
        fieldLines.push(`→ 제출 액션: ${block.submitLabel ?? '제출'} (actionId: ${block.actionId})`);
        sections.push({
          title: block.title ?? '입력 폼',
          badge: '[form]',
          lines: fieldLines,
        });
        break;
      }
    }
  }

  return sections;
}

export function renderUiDocumentCard(doc: UiDocument, sessionId?: string): string {
  const parts: string[] = [];
  parts.push(`**${formatStatusTag(doc.status)} ${formatStatusSymbol(doc.status)} ${stripAnsi(doc.title)}**`);

  const metaParts: string[] = [];
  if (doc.subtitle) metaParts.push(`\`${stripAnsi(doc.subtitle)}\``);
  if (doc.tags && doc.tags.length > 0) {
    metaParts.push(doc.tags.map((t) => `#${stripAnsi(t.label)}`).join(' '));
  }
  if (doc.meta) {
    for (const m of doc.meta) {
      metaParts.push(`${stripAnsi(m.key)}: \`${stripAnsi(m.value)}\``);
    }
  }
  if (sessionId) metaParts.push(`${pick('Session ID', '세션 ID')}: \`${stripAnsi(sessionId)}\``);
  if (metaParts.length > 0) {
    parts.push(metaParts.join(' · '));
  }

  for (const block of doc.blocks) {
    parts.push('');
    switch (block.type) {
      case 'chart': {
        const unit = block.unit ? ` ${block.unit}` : '';
        const badge = block.unit ? ` [${block.unit}]` : ' [chart]';
        parts.push(`**${stripAnsi(block.title)}${badge}**`);
        for (const s of block.series) {
          if (s.values.length === 0) continue;
          const min = Math.min(...s.values);
          const max = Math.max(...s.values);
          const last = s.values[s.values.length - 1] ?? 0;
          if (s.values.length >= 2) {
            parts.push('```text');
            parts.push(renderBrailleChart(s.values, { unit: block.unit ?? '' }));
            parts.push('```');
            parts.push(`${stripAnsi(s.label)} · last=${last}${unit}, min=${min}, max=${max}`);
          } else {
            parts.push(`${stripAnsi(s.label)}: ${renderAsciiSparkline(s.values)} (last=${last}${unit}, min=${min}, max=${max})`);
          }
        }
        break;
      }
      case 'kv': {
        parts.push(`**${stripAnsi(block.title ?? pick('Items', '항목'))}**`);
        parts.push(`| ${pick('Key', '항목')} | ${pick('Value', '값')} |`);
        parts.push('| --- | --- |');
        for (const item of block.items) {
          const val = item.masked ? '••••••••' : item.value;
          const prefix =
            item.tone === 'error'
              ? '✗ '
              : item.tone === 'warn'
                ? '▲ '
                : item.tone === 'ok'
                  ? '✓ '
                  : '';
          parts.push(`| ${escapeMdCell(item.key)} | ${prefix}${escapeMdCell(val)} |`);
        }
        break;
      }
      case 'table': {
        parts.push(`**${stripAnsi(block.title ?? pick('Table', '표'))} [${block.rows.length} rows]**`);
        parts.push(`| ${block.columns.map(escapeMdCell).join(' | ')} |`);
        parts.push(`| ${block.columns.map(() => '---').join(' | ')} |`);
        for (const row of block.rows) {
          parts.push(`| ${block.columns.map((_, i) => escapeMdCell(row[i] ?? '')).join(' | ')} |`);
        }
        break;
      }
      case 'code': {
        const lang = block.language ?? 'text';
        const title = block.title ? `${stripAnsi(block.title)} [${lang}]` : `${pick('Code / Logs', '코드 / 로그')} [${lang}]`;
        parts.push(`**${title}**`);
        parts.push(`\`\`\`${lang}`);
        parts.push(block.content.split('\n').slice(0, 40).map(stripAnsi).join('\n'));
        parts.push('```');
        break;
      }
      case 'diff': {
        parts.push(`**${stripAnsi(block.title ?? pick('Changes (Diff)', '변경 사항 (Diff)'))}**`);
        parts.push('```diff');
        parts.push(block.lines.map(stripAnsi).join('\n'));
        parts.push('```');
        break;
      }
      case 'callout': {
        const heading = `${stripAnsi(block.title ?? pick('Notice', '안내'))} ${formatStatusTag(block.tone)}`;
        const bodyLines = stripAnsi(block.body).split('\n');
        parts.push(`> **${heading}**`);
        for (const line of bodyLines) {
          parts.push(`> ${line}`);
        }
        break;
      }
      case 'actions': {
        parts.push(`**${stripAnsi(block.title ?? pick('Actions', '실행 가능 액션'))} [${block.buttons.length} actions]**`);
        for (const b of block.buttons) {
          parts.push(`- [${stripAnsi(b.label)}] (actionId: ${stripAnsi(b.id)})`);
        }
        break;
      }
      case 'form': {
        parts.push(`**${stripAnsi(block.title ?? pick('Form', '입력 폼'))} [form]**`);
        for (const f of block.fields) {
          const req = f.required ? '*' : '';
          const kind = f.kind ?? 'text';
          const def = f.defaultValue ? ` = ${f.defaultValue}` : '';
          const opts = f.options && f.options.length > 0 ? ` [${f.options.join(' | ')}]` : '';
          parts.push(`- ${stripAnsi(f.label)}${req} (${stripAnsi(f.name)}: ${kind})${def}${opts}`);
        }
        parts.push(`- ${pick('Submit action', '제출 액션')}: ${stripAnsi(block.submitLabel ?? pick('Submit', '제출'))} (actionId: ${stripAnsi(block.actionId)})`);
        break;
      }
    }
  }

  return parts.join('\n');
}
