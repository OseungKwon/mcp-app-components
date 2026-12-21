import type {
  ApprovalReviewCard,
  OverlaySessionItem,
  UiDocument,
} from '@agent-ui/core-runtime/protocol';
import {
  ANSI,
  THEME,
  displayWidth,
  fg,
  padOrTruncate,
  renderBrailleChart,
  renderSparkline,
} from './braille-chart.js';

export type { ApprovalReviewCard as OverlayReviewCard, OverlaySessionItem };

export interface OverlayViewState {
  sessions: OverlaySessionItem[];
  selectedSessionIndex: number;
  activePane: 'left' | 'center' | 'right';
  centerTab: 1 | 2 | 3;
  scrollOffset: number;
  statusToast?: string;
}

function pill(text: string, style: string): string {
  return `${style} ${text} ${ANSI.reset}`;
}

function provenancePill(prov?: string): string {
  switch (prov) {
    case 'verified':
      return pill('검증됨', THEME.pillGreen);
    case 'derived':
      return pill('규칙 도출', THEME.pillBlue);
    case 'estimated':
      return pill('추정치', THEME.pillAmber);
    default:
      return pill('확인 불가', THEME.pillGray);
  }
}

function riskPill(level: string): string {
  switch (level) {
    case 'critical':
      return pill('CRITICAL', THEME.pillRed);
    case 'high':
      return pill('HIGH', THEME.pillAmber);
    case 'medium':
      return pill('MEDIUM', THEME.pillBlue);
    default:
      return pill('LOW', THEME.pillGreen);
  }
}

function riskGauge(level: string): string {
  const map: Record<string, { filled: number; color: string }> = {
    critical: { filled: 5, color: THEME.red },
    high: { filled: 4, color: THEME.orange },
    medium: { filled: 3, color: THEME.yellow },
    low: { filled: 1, color: THEME.green },
  };
  const cfg = map[level] ?? map.low!;
  return `${cfg.color}${'■'.repeat(cfg.filled)}${THEME.dimText}${'□'.repeat(5 - cfg.filled)}${ANSI.reset}`;
}

function highlightJsonLine(line: string): string {
  return line
    .replace(/"([^"]+)"(\s*:)/g, `${THEME.blue}"$1"${ANSI.reset}$2`)
    .replace(/:\s*"([^"]*)"/g, `: ${THEME.green}"$1"${ANSI.reset}`)
    .replace(/:\s*(-?\d+(?:\.\d+)?)/g, `: ${THEME.yellow}$1${ANSI.reset}`)
    .replace(/:\s*(true|false|null)/g, `: ${THEME.purple}$1${ANSI.reset}`);
}

function highlightLogLine(line: string): string {
  if (/\b(ERROR|FATAL|CRITICAL|5\d\d)\b/i.test(line)) {
    return `${THEME.red}${line}${ANSI.reset}`;
  }
  if (/\b(WARN|WARNING|4\d\d)\b/i.test(line)) {
    return `${THEME.yellow}${line}${ANSI.reset}`;
  }
  if (/\b(INFO|OK|200)\b/i.test(line)) {
    return `${THEME.green}${line}${ANSI.reset}`;
  }
  return `${THEME.text}${line}${ANSI.reset}`;
}

type OverlayUiDocument = UiDocument;

const SERIES_RGB: Record<string, [number, number, number]> = {
  green: [80, 212, 128],
  amber: [242, 201, 76],
  red: [244, 102, 102],
  blue: [96, 178, 255],
  purple: [188, 140, 255],
  cyan: [86, 212, 221],
};
const DEFAULT_SERIES_PALETTE: Array<[number, number, number]> = [
  [80, 212, 128],
  [242, 201, 76],
  [96, 178, 255],
  [244, 102, 102],
  [188, 140, 255],
  [86, 212, 221],
];

function tagToneStyle(tone?: string): string {
  switch (tone) {
    case 'green':
      return THEME.pillGreen;
    case 'amber':
      return THEME.pillAmber;
    case 'red':
      return THEME.pillRed;
    case 'blue':
      return THEME.pillBlue;
    case 'purple':
      return THEME.pillPurple;
    default:
      return THEME.pillGray;
  }
}

function docStatusPill(status?: string): string {
  switch (status) {
    case 'ok':
      return pill('OK', THEME.pillGreen);
    case 'warn':
      return pill('WARN', THEME.pillAmber);
    case 'error':
      return pill('ERROR', THEME.pillRed);
    default:
      return pill('INFO', THEME.pillBlue);
  }
}

function kvToneColor(tone?: string): string {
  switch (tone) {
    case 'ok':
      return THEME.green;
    case 'warn':
      return THEME.yellow;
    case 'error':
      return THEME.red;
    case 'info':
      return THEME.blue;
    case 'muted':
      return THEME.dimText;
    default:
      return THEME.text;
  }
}

function getUiDocument(item: OverlaySessionItem): OverlayUiDocument | null {
  const doc = item.uiPayload?.document as OverlayUiDocument | undefined;
  if (doc && typeof doc === 'object' && Array.isArray(doc.blocks)) {
    return doc;
  }
  return null;
}

function renderUniversalDocumentLines(
  doc: OverlayUiDocument,
  centerTab: 1 | 2 | 3,
  innerW: number,
  height: number,
  options: { header?: boolean } = {},
): string[] {
  const lines: string[] = [];
  if (options.header !== false) {
    lines.push(
      `${docStatusPill(doc.status)}  ${THEME.text}${ANSI.bold}${doc.title}${ANSI.reset}${
        doc.subtitle ? `  ${THEME.muted}${doc.subtitle}${ANSI.reset}` : ''
      }`,
    );
    lines.push(
      `${THEME.muted}View:${ANSI.reset} ${
        centerTab === 1 ? pill('1:All', THEME.pillBlue) : `${THEME.dimText}[1:All]${ANSI.reset}`
      } ${
        centerTab === 2 ? pill('2:Charts & KV', THEME.pillBlue) : `${THEME.dimText}[2:Charts & KV]${ANSI.reset}`
      } ${
        centerTab === 3 ? pill('3:Tables & Logs', THEME.pillBlue) : `${THEME.dimText}[3:Tables & Logs]${ANSI.reset}`
      }`,
    );
    lines.push(`${THEME.border}${'─'.repeat(innerW)}${ANSI.reset}`);
  }

  const visibleBlocks = doc.blocks.filter((b) => {
    if (centerTab === 1) return true;
    if (centerTab === 2) return b.type === 'chart' || b.type === 'kv' || b.type === 'callout';
    return b.type === 'table' || b.type === 'code' || b.type === 'diff';
  });

  if (visibleBlocks.length === 0) {
    lines.push(`${THEME.dimText}(현재 탭에 해당하는 블록이 없습니다. 1 키로 전체 보기로 전환하세요.)${ANSI.reset}`);
    return lines;
  }

  for (let bi = 0; bi < visibleBlocks.length; bi++) {
    const block = visibleBlocks[bi]!;
    if (bi > 0) lines.push('');

    switch (block.type) {
      case 'callout': {
        const titlePart = block.title ? ` ${THEME.text}${ANSI.bold}${block.title}${ANSI.reset}` : '';
        lines.push(`${docStatusPill(block.tone)}${titlePart}`);
        for (const bl of block.body.split('\n')) {
          lines.push(`  ${THEME.text}${bl}${ANSI.reset}`);
        }
        break;
      }
      case 'chart': {
        const chartH = Math.min(8, Math.max(6, Math.floor((height - 10) / 2)));
        const chartLines = renderBrailleChart({
          title: block.title,
          unit: block.unit,
          width: innerW,
          height: chartH,
          series: block.series.map((s, si) => ({
            label: s.label,
            color: (s.color && SERIES_RGB[s.color]) || DEFAULT_SERIES_PALETTE[si % DEFAULT_SERIES_PALETTE.length]!,
            values: s.values,
          })),
        });
        lines.push(...chartLines);
        break;
      }
      case 'kv': {
        if (block.title) {
          lines.push(`${THEME.blue}${ANSI.bold}${block.title}${ANSI.reset}`);
        }
        const maxKeyW = Math.min(24, Math.max(...block.items.map((it) => displayWidth(it.key)), 6));
        for (const it of block.items) {
          const keyStr = padOrTruncate(it.key, maxKeyW);
          const valStr = it.masked
            ? `${THEME.yellow}•••••••• (masked)${ANSI.reset}`
            : `${kvToneColor(it.tone)}${it.value}${ANSI.reset}`;
          lines.push(`  ${THEME.muted}${keyStr}${ANSI.reset}  ${valStr}`);
        }
        break;
      }
      case 'table': {
        if (block.title) {
          lines.push(`${THEME.blue}${ANSI.bold}${block.title}${ANSI.reset} ${THEME.dimText}[${block.rows.length}]${ANSI.reset}`);
        }
        const colCount = Math.max(1, block.columns.length);
        const sepW = (colCount - 1) * 3;
        const availW = Math.max(colCount * 4, innerW - 2 - sepW);
        const rawWidths = block.columns.map((c, ci) =>
          Math.max(displayWidth(c), ...block.rows.map((r) => displayWidth(r[ci] ?? '')), 4),
        );
        const totalRaw = rawWidths.reduce((a, b) => a + b, 0) || 1;
        const colWidths = rawWidths.map((w) =>
          totalRaw <= availW ? w : Math.max(4, Math.floor((w / totalRaw) * availW)),
        );

        const headerRow = block.columns
          .map((c, ci) => `${THEME.yellow}${ANSI.bold}${padOrTruncate(c, colWidths[ci]!)}${ANSI.reset}`)
          .join(` ${THEME.border}│${ANSI.reset} `);
        const dividerRow = colWidths.map((w) => '─'.repeat(w)).join('─┼─');
        lines.push(`  ${headerRow}`);
        lines.push(`  ${THEME.border}${dividerRow}${ANSI.reset}`);
        for (const row of block.rows) {
          const formatted = block.columns
            .map((_, ci) => `${THEME.text}${padOrTruncate(row[ci] ?? '', colWidths[ci]!)}${ANSI.reset}`)
            .join(` ${THEME.border}│${ANSI.reset} `);
          lines.push(`  ${formatted}`);
        }
        break;
      }
      case 'code': {
        const langBadge = block.language ? ` ${pill(block.language, THEME.pillGray)}` : '';
        lines.push(`${THEME.blue}${ANSI.bold}${block.title ?? 'Code / Logs'}${ANSI.reset}${langBadge}`);
        const isJson = block.language?.toLowerCase() === 'json';
        const isLog = block.language?.toLowerCase() === 'log' || block.language?.toLowerCase() === 'logs';
        for (const cl of block.content.split('\n').slice(0, 30)) {
          const rendered = isJson ? highlightJsonLine(cl) : isLog ? highlightLogLine(cl) : `${THEME.text}${cl}${ANSI.reset}`;
          lines.push(`  ${rendered}`);
        }
        break;
      }
      case 'diff': {
        if (block.title) {
          lines.push(`${THEME.blue}${ANSI.bold}${block.title}${ANSI.reset}`);
        }
        for (const dl of block.lines) {
          const col = dl.startsWith('+') ? THEME.green : dl.startsWith('-') ? THEME.red : THEME.muted;
          lines.push(`  ${col}${dl}${ANSI.reset}`);
        }
        break;
      }
      case 'actions': {
        lines.push(`${THEME.blue}${ANSI.bold}${block.title ?? 'Actions'}${ANSI.reset}`);
        const rendered = block.buttons
          .map((btn) => {
            const style =
              btn.tone === 'primary'
                ? THEME.pillBlue
                : btn.tone === 'danger'
                  ? THEME.pillRed
                  : THEME.pillGray;
            return `${pill(btn.label, style)} ${THEME.dimText}(${btn.id})${ANSI.reset}`;
          })
          .join('  ');
        lines.push(`  ${rendered}`);
        break;
      }
      case 'form': {
        lines.push(
          `${THEME.blue}${ANSI.bold}${block.title ?? 'Form'}${ANSI.reset} ${pill(block.actionId, THEME.pillPurple)}`,
        );
        for (const field of block.fields) {
          const req = field.required ? `${THEME.red}*${ANSI.reset}` : '';
          const val = field.defaultValue ?? field.placeholder ?? '';
          lines.push(
            `  ${THEME.muted}${field.label}${req}${ANSI.reset} (${field.kind ?? 'text'}): ${THEME.text}${val}${ANSI.reset}`,
          );
        }
        lines.push(`  ${pill(block.submitLabel ?? '제출', THEME.pillBlue)}`);
        break;
      }
    }
  }

  return lines;
}

function drawBox(
  title: string,
  subtitle: string,
  bodyLines: string[],
  width: number,
  height: number,
  focused: boolean,
): string[] {
  const innerW = Math.max(4, width - 2);
  const innerH = Math.max(1, height - 2);
  const borderCol = focused ? THEME.borderFocus : THEME.border;

  const headerText = subtitle
    ? `${THEME.text}${ANSI.bold}${title}${ANSI.reset} ${THEME.muted}${subtitle}${ANSI.reset}`
    : `${THEME.text}${ANSI.bold}${title}${ANSI.reset}`;
  const headerW = displayWidth(headerText);
  const topFill = Math.max(1, innerW - headerW - 3);

  const out: string[] = [];
  out.push(`${borderCol}╭─ ${ANSI.reset}${headerText}${borderCol} ${'─'.repeat(topFill)}╮${ANSI.reset}`);

  for (let i = 0; i < innerH; i++) {
    const line = bodyLines[i] ?? '';
    const fitted = padOrTruncate(line, innerW - 2);
    out.push(`${borderCol}│${ANSI.reset} ${fitted} ${borderCol}│${ANSI.reset}`);
  }

  out.push(`${borderCol}╰${'─'.repeat(innerW)}╯${ANSI.reset}`);
  return out;
}

function buildLeftPane(state: OverlayViewState, width: number, height: number): string[] {
  const lines: string[] = [];
  state.sessions.forEach((s, idx) => {
    const isSel = idx === state.selectedSessionIndex;
    const dot =
      s.status === 'pending_approval'
        ? `${THEME.yellow}●${ANSI.reset}`
        : s.status === 'completed'
          ? `${THEME.green}●${ANSI.reset}`
          : s.status === 'cancelled'
            ? `${THEME.red}●${ANSI.reset}`
            : `${THEME.dimText}○${ANSI.reset}`;

    const marker = isSel ? `${THEME.yellow}▸${ANSI.reset}` : ' ';
    const label = `${s.componentId}`;
    const shortId = s.sessionId.slice(0, 12);
    const row = `${marker}${dot} ${isSel ? `${THEME.yellow}${ANSI.bold}` : THEME.text}${label}${ANSI.reset} ${THEME.dimText}${shortId}${ANSI.reset}`;
    if (isSel) {
      lines.push(`${THEME.bgSelected}${padOrTruncate(row, Math.max(4, width - 4))}${ANSI.reset}`);
    } else {
      lines.push(row);
    }
  });

  if (lines.length === 0) {
    lines.push(`${THEME.dimText}(활성 세션 없음)${ANSI.reset}`);
  }

  return drawBox(
    'Sessions',
    `[${state.sessions.length}]`,
    lines,
    width,
    height,
    state.activePane === 'left',
  );
}

function buildCenterPane(state: OverlayViewState, width: number, height: number): string[] {
  const item = state.sessions[state.selectedSessionIndex];
  const innerW = Math.max(20, width - 4);
  if (!item) {
    return drawBox('Stage', '', [`${THEME.muted}표시할 컴포넌트가 없습니다.${ANSI.reset}`], width, height, state.activePane === 'center');
  }

  const lines: string[] = [];

  if (item.pendingPlan) {
    const { planId, planHash, expiresAt, reviewCard } = item.pendingPlan;
    lines.push(
      `${riskPill(reviewCard.risk.level)}  ${riskGauge(reviewCard.risk.level)}  ${THEME.text}${ANSI.bold}${reviewCard.summary?.headline ?? item.title} · 사용자 명시적 승인 대기${ANSI.reset}`,
    );
    lines.push(
      `${THEME.muted}planId:${ANSI.reset} ${THEME.text}${planId}${ANSI.reset}   ${THEME.muted}hash:${ANSI.reset} ${THEME.dimText}${planHash.slice(0, 18)}…${ANSI.reset}   ${THEME.muted}만료:${ANSI.reset} ${THEME.dimText}${expiresAt.slice(11, 19)}Z${ANSI.reset}`,
    );
    lines.push(`${THEME.border}${'─'.repeat(innerW)}${ANSI.reset}`);

    if (reviewCard.summary) {
      const { explanation, check } = reviewCard.summary;
      if (check.status === 'mismatch') {
        lines.push(`${THEME.red}${ANSI.bold}⚠️ AI 설명과 실제 코드가 달라요. 승인하기 전에 꼭 확인해 주세요.${ANSI.reset}`);
      }
      lines.push(`${THEME.blue}${ANSI.bold}AI 설명${ANSI.reset} ${THEME.muted}에이전트가 쓴 글${ANSI.reset}`);
      lines.push(`  ${THEME.text}${explanation ?? '(설명 없음)'}${ANSI.reset}`);
      const mark = check.status === 'match' ? `${THEME.green}✓ AI 설명과 같아요${ANSI.reset}` : check.status === 'mismatch' ? `${THEME.red}✗ AI 설명과 달라요${ANSI.reset}` : '';
      lines.push(`${THEME.blue}${ANSI.bold}서버 확인${ANSI.reset} ${mark}`);
      lines.push(`  ${THEME.text}${check.text}${ANSI.reset}`);
      lines.push('');
    }

    lines.push(`${THEME.blue}${ANSI.bold}원문 명령${ANSI.reset}`);
    lines.push(`  ${THEME.green}$${ANSI.reset} ${THEME.text}${ANSI.bold}${reviewCard.commandPreview}${ANSI.reset}`);
    lines.push('');

    lines.push(`${THEME.blue}${ANSI.bold}사이드이펙트${ANSI.reset} ${provenancePill(reviewCard.sideEffects.provenance)}`);
    for (const eff of reviewCard.sideEffects.value) {
      lines.push(`  ${THEME.yellow}•${ANSI.reset} ${THEME.text}${eff}${ANSI.reset}`);
    }

    if (reviewCard.diff?.value) {
      lines.push('');
      lines.push(`${THEME.blue}${ANSI.bold}변경 미리보기 (Diff)${ANSI.reset} ${provenancePill(reviewCard.diff.provenance)}`);
      for (const dLine of reviewCard.diff.value.split('\n')) {
        const col = dLine.startsWith('-') ? THEME.red : dLine.startsWith('+') ? THEME.green : THEME.muted;
        lines.push(`  ${col}${dLine}${ANSI.reset}`);
      }
    }

    if (reviewCard.rollback) {
      lines.push('');
      lines.push(`${THEME.blue}${ANSI.bold}롤백 명령${ANSI.reset} ${provenancePill(reviewCard.rollback.provenance)}`);
      lines.push(
        reviewCard.rollback.value
          ? `  ${THEME.green}$${ANSI.reset} ${THEME.text}${reviewCard.rollback.value}${ANSI.reset}`
          : `  ${THEME.red}⚠ 자동 롤백 불가 (영구 변경)${ANSI.reset}`,
      );
    }

    if (reviewCard.costEstimate) {
      lines.push('');
      lines.push(`${THEME.blue}${ANSI.bold}예상 비용${ANSI.reset} ${provenancePill(reviewCard.costEstimate.provenance)}`);
      lines.push(`  ${THEME.muted}${reviewCard.costEstimate.value ?? '산출 불가'}${ANSI.reset}`);
    }

    if (reviewCard.details && reviewCard.details.length > 0) {
      lines.push('');
      lines.push(
        ...renderUniversalDocumentLines({ title: '추가 정보', blocks: reviewCard.details }, 1, innerW, height, {
          header: false,
        }),
      );
    }

    lines.push('');
    lines.push(`${THEME.border}${'─'.repeat(innerW)}${ANSI.reset}`);
    lines.push(
      `  ${pill('Enter: 승인 및 1회 실행', THEME.pillGreen)}   ${pill('c: 취소', THEME.pillRed)}   ${pill('Esc: 에이전트로 복귀', THEME.pillGray)}`,
    );

    const sliced = lines.slice(state.scrollOffset);
    return drawBox(item.title, 'Approval Gate', sliced, width, height, state.activePane === 'center');
  }

  // Completed / Inspection View (Universal UiDocument, cURL Viewer, 또는 실행 완료 AWS)
  const summary = item.summary ?? {};
  const uiDoc = getUiDocument(item);
  const isCurl = item.componentId === 'curl-viewer';

  if (uiDoc) {
    lines.push(...renderUniversalDocumentLines(uiDoc, state.centerTab, innerW, height));
  } else if (isCurl) {
    const method = String(summary.method ?? 'GET');
    const origin = String(summary.origin ?? '');
    const reqPath = String(summary.path ?? '/');
    const status = Number(summary.status ?? 200);
    const statusText = String(summary.statusText ?? 'OK');
    const durationMs = Number(summary.durationMs ?? 0);
    const sizeBytes = Number(summary.sizeBytes ?? 0);

    const methodStyle =
      method === 'GET' ? THEME.pillGreen : method === 'DELETE' ? THEME.pillRed : THEME.pillAmber;
    const statusStyle = status >= 200 && status < 300 ? THEME.pillGreen : status >= 400 ? THEME.pillRed : THEME.pillAmber;

    lines.push(
      `${pill(method, methodStyle)} ${THEME.text}${ANSI.bold}${origin}${reqPath}${ANSI.reset}  ${pill(`${status} ${statusText}`, statusStyle)}`,
    );
    lines.push(
      `${THEME.muted}Latency:${ANSI.reset} ${THEME.green}${durationMs}ms${ANSI.reset}   ${THEME.muted}Size:${ANSI.reset} ${THEME.blue}${sizeBytes}B${ANSI.reset}   ${THEME.muted}Tabs:${ANSI.reset} ${
        state.centerTab === 1 ? pill('1:Metrics+Body', THEME.pillBlue) : `${THEME.dimText}[1:Metrics+Body]${ANSI.reset}`
      } ${
        state.centerTab === 2 ? pill('2:Headers', THEME.pillBlue) : `${THEME.dimText}[2:Headers]${ANSI.reset}`
      } ${
        state.centerTab === 3 ? pill('3:Raw JSON', THEME.pillBlue) : `${THEME.dimText}[3:Raw JSON]${ANSI.reset}`
      }`,
    );
    lines.push(`${THEME.border}${'─'.repeat(innerW)}${ANSI.reset}`);

    const history = item.latencyHistory ?? [
      Math.max(40, durationMs + 140),
      Math.max(35, durationMs + 85),
      Math.max(30, durationMs + 42),
      Math.max(25, durationMs - 15),
      Math.max(20, durationMs + 28),
      durationMs || 120,
    ];
    const ttfbSeries = history.map((v) => Math.round(v * 0.72));
    const tlsSeries = history.map((v) => Math.round(v * 0.22));

    if (state.centerTab === 1) {
      const chartH = Math.min(9, Math.max(6, Math.floor((height - 10) / 2)));
      const chartLines = renderBrailleChart({
        title: 'http/latency_ms',
        unit: 'ms',
        width: innerW,
        height: chartH,
        series: [
          { label: 'total', color: [80, 212, 128], values: history },
          { label: 'ttfb', color: [242, 201, 76], values: ttfbSeries },
          { label: 'tls', color: [96, 178, 255], values: tlsSeries },
        ],
      });
      lines.push(...chartLines);
      lines.push('');

      const resp = (item.uiPayload?.response ?? {}) as { bodyRaw?: string };
      const bodyRaw = resp.bodyRaw ?? JSON.stringify(summary, null, 2);
      let pretty = bodyRaw;
      try {
        pretty = JSON.stringify(JSON.parse(bodyRaw), null, 2);
      } catch {
        // plain text
      }
      lines.push(`${THEME.blue}${ANSI.bold}Response Body Preview${ANSI.reset}`);
      for (const bl of pretty.split('\n').slice(0, 12)) {
        lines.push(`  ${highlightJsonLine(bl)}`);
      }
    } else if (state.centerTab === 2) {
      const req = (item.uiPayload?.request ?? {}) as { headers?: Array<{ key: string; value: string; masked?: boolean }> };
      const headers = req.headers ?? [];
      lines.push(`${THEME.blue}${ANSI.bold}Request Headers (${headers.length})${ANSI.reset}`);
      if (headers.length === 0) {
        lines.push(`  ${THEME.dimText}(커스텀 헤더 없음)${ANSI.reset}`);
      } else {
        for (const h of headers) {
          const val = h.masked ? `${THEME.yellow}•••••••• (SecretVault Masked)${ANSI.reset}` : `${THEME.green}${h.value}${ANSI.reset}`;
          lines.push(`  ${THEME.blue}${h.key}${ANSI.reset}: ${val}`);
        }
      }
    } else {
      const resp = (item.uiPayload?.response ?? {}) as { bodyRaw?: string };
      const raw = resp.bodyRaw ?? JSON.stringify(summary, null, 2);
      let pretty = raw;
      try {
        pretty = JSON.stringify(JSON.parse(raw), null, 2);
      } catch {
        // plain text
      }
      for (const bl of pretty.split('\n')) {
        lines.push(highlightJsonLine(bl));
      }
    }
  } else {
    // AWS 실행 완료 또는 기타 컴포넌트
    const statusBadge =
      item.status === 'completed'
        ? pill('EXECUTED', THEME.pillGreen)
        : item.status === 'cancelled'
          ? pill('CANCELLED', THEME.pillRed)
          : pill('READY', THEME.pillGray);
    lines.push(`${statusBadge}  ${THEME.text}${ANSI.bold}${item.title}${ANSI.reset}`);
    lines.push(`${THEME.border}${'─'.repeat(innerW)}${ANSI.reset}`);
    const pretty = JSON.stringify(summary, null, 2);
    for (const sl of pretty.split('\n')) {
      lines.push(highlightJsonLine(sl));
    }
    if (item.uiPayload?.output) {
      lines.push('');
      lines.push(`${THEME.blue}${ANSI.bold}Output${ANSI.reset}`);
      lines.push(`  ${THEME.green}${String(item.uiPayload.output)}${ANSI.reset}`);
    }
  }

  const innerH = Math.max(1, height - 2);
  const maxScroll = Math.max(0, lines.length - innerH);
  const clampedScroll = Math.min(Math.max(0, state.scrollOffset), maxScroll);
  if (state.activePane === 'center') {
    state.scrollOffset = clampedScroll;
  }
  const sliced = lines.slice(clampedScroll, clampedScroll + innerH);
  const baseSubtitle = uiDoc ? 'Declarative UI' : isCurl ? 'Metrics & Inspector' : 'Execution View';
  const scrollIndicator =
    maxScroll > 0
      ? ` ${clampedScroll + 1}-${Math.min(lines.length, clampedScroll + innerH)}/${lines.length}`
      : '';
  return drawBox(
    item.title,
    `${baseSubtitle}${scrollIndicator}`,
    sliced,
    width,
    height,
    state.activePane === 'center',
  );
}

function buildRightPane(state: OverlayViewState, width: number, height: number): string[] {
  const item = state.sessions[state.selectedSessionIndex];
  const lines: string[] = [];

  if (!item) {
    return drawBox('Overview', '', [], width, height, state.activePane === 'right');
  }

  const stateColor =
    item.status === 'completed'
      ? THEME.green
      : item.status === 'pending_approval'
        ? THEME.yellow
        : THEME.red;

  const uiDoc = getUiDocument(item);
  lines.push(`${THEME.muted}State:${ANSI.reset}   ${stateColor}${ANSI.bold}${item.status}${ANSI.reset}`);
  lines.push(`${THEME.muted}ID:${ANSI.reset}      ${THEME.text}${item.sessionId.slice(0, 16)}${ANSI.reset}`);
  lines.push(`${THEME.muted}Module:${ANSI.reset}  ${THEME.text}${item.componentId}${ANSI.reset}`);
  if (uiDoc?.tags && uiDoc.tags.length > 0) {
    const renderedTags = uiDoc.tags.slice(0, 3).map((t) => pill(t.label, tagToneStyle(t.tone))).join(' ');
    lines.push(`${THEME.muted}Tags:${ANSI.reset}    ${renderedTags}`);
  } else {
    lines.push(
      `${THEME.muted}Tags:${ANSI.reset}    ${pill('mcp-ui', THEME.pillAmber)} ${pill('truecolor', THEME.pillPurple)}`,
    );
  }
  lines.push('');
  if (uiDoc?.meta && uiDoc.meta.length > 0) {
    lines.push(`${THEME.text}${ANSI.bold}Document Meta${ANSI.reset}`);
    for (const m of uiDoc.meta.slice(0, 6)) {
      lines.push(`${THEME.muted}${m.key}:${ANSI.reset} ${THEME.text}${m.value}${ANSI.reset}`);
    }
    lines.push('');
  } else {
    lines.push(`${THEME.text}${ANSI.bold}Security Guard${ANSI.reset}`);
    lines.push(`${THEME.muted}Vault:${ANSI.reset}   ${THEME.green}Origin-Bound TTL${ANSI.reset}`);
    lines.push(`${THEME.muted}Gate:${ANSI.reset}    ${THEME.blue}2-Stage CAS Plan${ANSI.reset}`);
    lines.push(`${THEME.muted}SSRF:${ANSI.reset}    ${THEME.green}Lookup-Time Pin${ANSI.reset}`);
    lines.push('');
  }
  lines.push(`${THEME.text}${ANSI.bold}System Spark${ANSI.reset}`);
  lines.push(`${THEME.muted}Latency:${ANSI.reset} ${renderSparkline([180, 140, 210, 95, 110, 88, 102], [80, 212, 128], Math.max(8, width - 16))}`);
  lines.push(`${THEME.muted}Memory:${ANSI.reset}  ${renderSparkline([42, 44, 43, 47, 46, 45, 44], [96, 178, 255], Math.max(8, width - 16))}`);
  lines.push('');
  lines.push(`${THEME.text}${ANSI.bold}Keybindings${ANSI.reset}`);
  lines.push(`${THEME.yellow}↑ / ↓${ANSI.reset}   ${THEME.muted}세션 / 스크롤${ANSI.reset}`);
  lines.push(`${THEME.yellow}Tab${ANSI.reset}     ${THEME.muted}패인 전환${ANSI.reset}`);
  lines.push(`${THEME.yellow}1 2 3${ANSI.reset}   ${THEME.muted}인스펙터 탭${ANSI.reset}`);
  lines.push(`${THEME.green}Enter${ANSI.reset}   ${THEME.muted}승인 및 1회 실행${ANSI.reset}`);
  lines.push(`${THEME.red}c${ANSI.reset}       ${THEME.muted}계획 취소${ANSI.reset}`);
  lines.push(`${THEME.text}Esc / q${ANSI.reset} ${THEME.muted}에이전트로 복귀${ANSI.reset}`);

  const innerH = Math.max(1, height - 2);
  const maxScroll = Math.max(0, lines.length - innerH);
  const clampedScroll = state.activePane === 'right' ? Math.min(Math.max(0, state.scrollOffset), maxScroll) : 0;
  if (state.activePane === 'right') {
    state.scrollOffset = clampedScroll;
  }
  const sliced = lines.slice(clampedScroll, clampedScroll + innerH);
  const scrollIndicator =
    maxScroll > 0 ? ` ${clampedScroll + 1}-${Math.min(lines.length, clampedScroll + innerH)}/${lines.length}` : '';

  return drawBox('Overview', `Inspector${scrollIndicator}`, sliced, width, height, state.activePane === 'right');
}

/**
 * 전체 터미널 크기(cols x rows)에 정확히 맞춘 3패인 24-bit TrueColor 프레임 문자열을 생성한다.
 * - 실제 cols/rows를 절대 초과하지 않고, 행마다 절대 커서 좌표(\x1b[r;1H)로 출력해
 *   터미널 자체 스크롤/줄바꿈 없이 내부 패인 컨텐츠만 스크롤되도록 보장한다.
 */
export function renderOverlayFrame(state: OverlayViewState, cols: number, rows: number): string {
  const safeCols = Math.max(40, Math.floor(cols));
  const safeRows = Math.max(10, Math.floor(rows));
  const bodyH = safeRows - 1; // 하단 1줄 상태바 제외

  let leftW = 0;
  let rightW = 0;
  let centerW = safeCols;

  if (safeCols >= 90) {
    leftW = Math.min(26, Math.max(18, Math.floor(safeCols * 0.21)));
    rightW = Math.min(32, Math.max(22, Math.floor(safeCols * 0.25)));
    centerW = safeCols - leftW - rightW;
  } else if (safeCols >= 64) {
    leftW = Math.max(16, Math.floor(safeCols * 0.26));
    centerW = safeCols - leftW;
  }

  const leftLines = leftW > 0 ? buildLeftPane(state, leftW, bodyH) : [];
  const centerLines = buildCenterPane(state, centerW, bodyH);
  const rightLines = rightW > 0 ? buildRightPane(state, rightW, bodyH) : [];

  const composed: string[] = [];
  for (let r = 0; r < bodyH; r++) {
    const rowStr = `${leftLines[r] ?? ''}${centerLines[r] ?? ''}${rightLines[r] ?? ''}`;
    composed.push(`${ANSI.moveTo(r + 1, 1)}${padOrTruncate(rowStr, safeCols)}`);
  }

  const activeItem = state.sessions[state.selectedSessionIndex];
  const leftStatus = ` ${fg(242, 201, 76)}◆ agent-ui-runtime${ANSI.reset}${THEME.bgStatus} • ${THEME.text}${activeItem?.componentId ?? 'idle'}${ANSI.reset}${THEME.bgStatus}${
    state.statusToast ? ` • ${THEME.green}${state.statusToast}${ANSI.reset}${THEME.bgStatus}` : ''
  }`;
  const rightStatus = `${THEME.muted}↑↓/Wheel:scroll  Tab:pane  1-3:tab  Enter:approve  c:cancel  Esc:return ${ANSI.reset}`;

  const leftWStatus = displayWidth(leftStatus);
  const rightWStatus = displayWidth(rightStatus);
  let statusContent: string;
  if (leftWStatus + rightWStatus + 1 <= safeCols) {
    const gap = safeCols - leftWStatus - rightWStatus;
    statusContent = `${leftStatus}${' '.repeat(gap)}${rightStatus}`;
  } else {
    statusContent = padOrTruncate(leftStatus, safeCols);
  }
  const statusBar = `${ANSI.moveTo(safeRows, 1)}${THEME.bgStatus}${statusContent}${ANSI.reset}`;
  composed.push(statusBar);

  return composed.join('');
}
