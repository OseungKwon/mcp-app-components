/**
 * 24-bit TrueColor ANSI 유틸리티 및 고해상도 유니코드 브레일(⣿) 차트 엔진
 * WandB LEET (Ratatui) 스타일의 다크 대시보드 팔레트와 2x4 서브픽셀 브레일 캔버스를 제공한다.
 */

export const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  italic: '\x1b[3m',
  altScreenOn: '\x1b[?1049h',
  altScreenOff: '\x1b[?1049l',
  cursorHide: '\x1b[?25l',
  cursorShow: '\x1b[?25h',
  clearHome: '\x1b[2J\x1b[H',
  moveTo: (row: number, col: number) => `\x1b[${row};${col}H`,
};

export function fg(r: number, g: number, b: number): string {
  return `\x1b[38;2;${r};${g};${b}m`;
}

export function bg(r: number, g: number, b: number): string {
  return `\x1b[48;2;${r};${g};${b}m`;
}

export const THEME = {
  bgMain: bg(18, 19, 24),
  bgPanel: bg(24, 26, 33),
  bgSelected: bg(49, 44, 24),
  bgStatus: bg(30, 32, 40),
  border: fg(62, 67, 82),
  borderFocus: fg(210, 214, 224),
  text: fg(224, 228, 236),
  muted: fg(125, 133, 150),
  dimText: fg(88, 95, 112),
  green: fg(80, 212, 128),
  yellow: fg(242, 201, 76),
  blue: fg(96, 178, 255),
  red: fg(248, 113, 113),
  purple: fg(192, 132, 252),
  orange: fg(251, 146, 60),
  // 컬러 필 배지 (WandB LEET 태그 스타일)
  pillRed: `${bg(185, 45, 55)}${fg(255, 255, 255)}${ANSI.bold}`,
  pillAmber: `${bg(180, 115, 25)}${fg(255, 255, 255)}${ANSI.bold}`,
  pillGreen: `${bg(34, 130, 74)}${fg(255, 255, 255)}${ANSI.bold}`,
  pillBlue: `${bg(37, 99, 200)}${fg(255, 255, 255)}${ANSI.bold}`,
  pillPurple: `${bg(115, 65, 180)}${fg(255, 255, 255)}${ANSI.bold}`,
  pillGray: `${bg(58, 63, 78)}${fg(220, 224, 234)}`,
};

export interface BrailleSeries {
  label: string;
  color: [number, number, number];
  values: number[];
}

// 유니코드 브레일 도트 비트맵 (2 cols x 4 rows per character)
const BRAILLE_BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

/**
 * 다중 시리즈 브레일 라인 차트를 지정한 문자 폭/높이로 렌더링한다.
 */
export function renderBrailleChart(params: {
  title: string;
  series: BrailleSeries[];
  width: number;
  height: number;
  unit?: string;
}): string[] {
  const { title, series, width, height, unit = '' } = params;
  const chartHeight = Math.max(4, height - 2);
  const yAxisWidth = 7;
  const plotCols = Math.max(10, width - yAxisWidth - 2);
  const pxW = plotCols * 2;
  const pxH = chartHeight * 4;

  const allVals = series.flatMap((s) => s.values);
  const rawMin = allVals.length > 0 ? Math.min(...allVals) : 0;
  const rawMax = allVals.length > 0 ? Math.max(...allVals) : 1;
  const minVal = rawMin === rawMax ? rawMin - 1 : rawMin;
  const maxVal = rawMin === rawMax ? rawMax + 1 : rawMax;

  // 각 셀에 (브레일 비트마스크, 대표 색상) 저장
  const bits: number[][] = Array.from({ length: chartHeight }, () => Array(plotCols).fill(0));
  const colors: Array<Array<[number, number, number] | null>> = Array.from({ length: chartHeight }, () =>
    Array(plotCols).fill(null),
  );

  const plotDot = (px: number, py: number, color: [number, number, number]) => {
    const cx = Math.floor(px / 2);
    const cy = Math.floor(py / 4);
    if (cx < 0 || cx >= plotCols || cy < 0 || cy >= chartHeight) return;
    const dx = px % 2;
    const dy = py % 4;
    bits[cy]![cx]! |= BRAILLE_BITS[dy]![dx]!;
    colors[cy]![cx] = color;
  };

  for (const s of series) {
    if (s.values.length === 0) continue;
    let prevX = -1;
    let prevY = -1;
    for (let i = 0; i < s.values.length; i++) {
      const v = s.values[i]!;
      const px = s.values.length === 1 ? Math.floor(pxW / 2) : Math.round((i / (s.values.length - 1)) * (pxW - 1));
      const norm = (v - minVal) / (maxVal - minVal);
      const py = Math.round((1 - norm) * (pxH - 1));

      if (prevX >= 0) {
        // 브레젠험 선형 보간으로 부드러운 곡선 연결
        const steps = Math.max(Math.abs(px - prevX), Math.abs(py - prevY), 1);
        for (let step = 0; step <= steps; step++) {
          const ix = Math.round(prevX + ((px - prevX) * step) / steps);
          const iy = Math.round(prevY + ((py - prevY) * step) / steps);
          plotDot(ix, iy, s.color);
        }
      } else {
        plotDot(px, py, s.color);
      }
      prevX = px;
      prevY = py;
    }
  }

  const formatNum = (n: number) => {
    const abs = Math.abs(n);
    if (abs >= 1000) return `${(n / 1000).toFixed(1)}k`;
    if (Number.isInteger(n)) return `${n}${unit}`;
    return `${n.toFixed(1)}${unit}`;
  };

  const lines: string[] = [];
  // 헤더 + 인라인 범례
  const legend = series
    .map((s) => {
      const last = s.values[s.values.length - 1];
      const valText = last !== undefined ? ` ${formatNum(last)}` : '';
      return `${fg(...s.color)}━━${ANSI.reset} ${THEME.muted}${s.label}${valText}${ANSI.reset}`;
    })
    .join('  ');
  lines.push(`${THEME.text}${ANSI.bold}${title}${ANSI.reset}  ${legend}`);

  const midVal = (minVal + maxVal) / 2;
  for (let row = 0; row < chartHeight; row++) {
    let yLabel = '';
    if (row === 0) yLabel = formatNum(maxVal);
    else if (row === Math.floor(chartHeight / 2)) yLabel = formatNum(midVal);
    else if (row === chartHeight - 1) yLabel = formatNum(minVal);

    const paddedY = yLabel.padStart(yAxisWidth, ' ');
    let rowStr = `${THEME.dimText}${paddedY} ┤${ANSI.reset}`;
    for (let col = 0; col < plotCols; col++) {
      const mask = bits[row]![col]!;
      const colRgb = colors[row]![col];
      if (mask === 0 || !colRgb) {
        rowStr += ' ';
      } else {
        rowStr += `${fg(...colRgb)}${String.fromCharCode(0x2800 + mask)}${ANSI.reset}`;
      }
    }
    lines.push(rowStr);
  }

  const xAxis = `${' '.repeat(yAxisWidth)} └${'─'.repeat(plotCols)}`;
  lines.push(`${THEME.dimText}${xAxis}${ANSI.reset}`);
  return lines;
}

/**
 * 1줄 브레일 스파크라인 (System Metrics 스타일)
 */
export function renderSparkline(values: number[], color: [number, number, number], width = 20): string {
  if (values.length === 0) return `${THEME.dimText}${'─'.repeat(width)}${ANSI.reset}`;
  const blocks = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const sampled: number[] = [];
  for (let i = 0; i < width; i++) {
    const idx = Math.min(values.length - 1, Math.floor((i / width) * values.length));
    sampled.push(values[idx]!);
  }
  const chars = sampled
    .map((v) => {
      const bi = Math.min(blocks.length - 1, Math.floor(((v - min) / span) * (blocks.length - 1)));
      return blocks[bi];
    })
    .join('');
  return `${fg(...color)}${chars}${ANSI.reset}`;
}

/**
 * 시각 폭(CJK 2칸, ANSI 시퀀스 0칸) 계산 및 폭 맞춤
 */
export function stripAnsi(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}

export function displayWidth(str: string): number {
  const clean = stripAnsi(str);
  let w = 0;
  for (const ch of clean) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x1100 && code <= 0x11ff) ||
      (code >= 0x3000 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff01 && code <= 0xff60) ||
      code >= 0x1f300
    ) {
      w += 2;
    } else {
      w += 1;
    }
  }
  return w;
}

export function padOrTruncate(str: string, targetWidth: number): string {
  const w = displayWidth(str);
  if (w === targetWidth) return str;
  if (w < targetWidth) return str + ' '.repeat(targetWidth - w);

  // ANSI를 보존하면서 안전하게 자르기
  let out = '';
  let cur = 0;
  let i = 0;
  while (i < str.length && cur < Math.max(0, targetWidth - 1)) {
    if (str[i] === '\x1b' && str[i + 1] === '[') {
      const end = str.indexOf('m', i);
      if (end !== -1) {
        out += str.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }
    const cp = str.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const cw = displayWidth(ch);
    if (cur + cw > targetWidth - 1) break;
    out += ch;
    cur += cw;
    i += ch.length;
  }
  const pad = Math.max(0, targetWidth - cur - 1);
  return `${out}${ANSI.reset}${THEME.dimText}…${ANSI.reset}${' '.repeat(pad)}`;
}
