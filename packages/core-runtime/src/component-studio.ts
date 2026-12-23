import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { mutateComponentCatalog } from './component-catalog.js';
import {
  detectEnabledOverride,
  discoverAllComponentManifests,
  importComponentManifest,
  invalidateManifestCache,
  resolveComponentDirs,
  resolveUserHome,
} from './component-loader.js';
import { pick } from './i18n.js';
import type { ApprovalSummary, UiBlock, UiDocument } from './protocol.js';
import type { AnyComponentDefinition, ComponentDefinition, RiskSummary } from './types.js';

/**
 * 대화 안에서 컴포넌트를 만들고 고치는 내장 컴포넌트 (도구 이름: save_component).
 *
 * 설치도 하나의 executor로 다뤄 기존 승인 게이트(planHash · 1회 실행 · GUI 승인 바 · TUI 오버레이 · Elicitation)를 그대로 쓴다.
 * 에이전트가 쓴 코드는 승인 전까지 절대 실행하지 않는다. 승인 전에는 esbuild 문법 검사와 정적 검사만 하고,
 * 실제로 불러와 검증하는 것은 승인 뒤이며, 실패하면 이전 상태로 되돌린다.
 */
export const COMPONENT_STUDIO_ID = 'component-studio';
export const COMPONENT_STUDIO_TOOL = 'save_component';

/** 내장 도구와 이름이 겹치면 컴포넌트 도구가 덮어쓸 수 있으므로 막는다 */
export const RESERVED_TOOL_NAMES = new Set([
  'view',
  'settings',
  'ui_state',
  'get_ui_payload',
  'approve_action_plan',
  'cancel_action_plan',
  'submit_ui_action',
  'manage_component_catalog',
  COMPONENT_STUDIO_TOOL,
  'change_component',
  'run_component',
]);

export const RESERVED_COMPONENT_IDS = new Set([
  COMPONENT_STUDIO_ID,
  'component-switch',
  'universal-view',
  'component-manager',
]);

const ID_PATTERN = /^[a-z][a-z0-9-]{1,40}$/;

export interface SourceAnalysis {
  errors: string[];
  warnings: string[];
  /** 승인자가 알아야 할 능력 (셸 실행 · 파일 · 네트워크 등) */
  capabilities: string[];
  mode: 'presenter' | 'executor';
  title?: string;
  toolName: string;
  lineCount: number;
}

type CapabilityKind = 'command' | 'eval' | 'env' | 'network' | 'fs' | 'process';

const CAPABILITY_RULES: Array<{
  kind: CapabilityKind;
  labelEn: string;
  labelKo: string;
  plainEn: string;
  plainKo: string;
  pattern: RegExp;
  high: boolean;
  denial?: RegExp;
}> = [
  {
    kind: 'command',
    labelEn: 'Shell command execution (runCommand · child_process)',
    labelKo: '셸 명령 실행 (runCommand · child_process)',
    plainEn: 'Runs shell commands on your machine',
    plainKo: '내 컴퓨터에서 명령을 실행해요',
    pattern: /\brunCommand\b|child_process|\bexecSync\b|\bspawn\(/,
    high: true,
    denial: /(명령|프로그램|실행)[^.!?\n]{0,24}(않|안\s|없|no\b)|(doesn'?t|does not|never|no)\b[^.!?\n]{0,24}(run|execute|command)/i,
  },
  {
    kind: 'eval',
    labelEn: 'Dynamic code execution (eval · new Function)',
    labelKo: '동적 코드 실행 (eval · new Function)',
    plainEn: 'Generates and executes code dynamically at runtime',
    plainKo: '코드를 그 자리에서 만들어 실행해요',
    pattern: /\beval\s*\(|new\s+Function\s*\(/,
    high: true,
    denial: /(실행)[^.!?\n]{0,24}(않|안\s|없)|(doesn'?t|does not|never|no)\b[^.!?\n]{0,24}(eval|dynamic)/i,
  },
  {
    kind: 'env',
    labelEn: 'Environment variable access (process.env)',
    labelKo: '환경 변수 읽기 (process.env)',
    plainEn: 'Reads environment variables',
    plainKo: '환경 변수를 읽어요',
    pattern: /process\.env/,
    high: true,
    denial: /(환경\s*변수|토큰|키|비밀)[^.!?\n]{0,24}(않|안\s|없)|(doesn'?t|does not|never|no)\b[^.!?\n]{0,24}(env|token|secret)/i,
  },
  {
    kind: 'network',
    labelEn: 'Network requests (fetch · http)',
    labelKo: '네트워크 요청 (fetch · http)',
    plainEn: 'Makes outbound network requests',
    plainKo: '인터넷에 접속해요',
    pattern: /\bfetch\s*\(|node:https?\b|['"]https?['"]/,
    high: true,
    denial: /(인터넷|네트워크|외부|접속|서버에\s*요청)[^.!?\n]{0,24}(않|안\s|없)|(doesn'?t|does not|never|no)\b[^.!?\n]{0,24}(network|internet|fetch|http)/i,
  },
  {
    kind: 'fs',
    labelEn: 'File read/write (fs)',
    labelKo: '파일 읽기 · 쓰기 (fs)',
    plainEn: 'Reads or writes local files',
    plainKo: '파일을 읽거나 써요',
    pattern: /node:fs\b|['"]fs['"]|['"]fs\/promises['"]/,
    high: false,
    denial: /(파일)[^.!?\n]{0,24}(않|안\s|없|바꾸지)|(doesn'?t|does not|never|no)\b[^.!?\n]{0,24}(file)/i,
  },
  {
    kind: 'process',
    labelEn: 'Direct process / globalThis access',
    labelKo: 'process · globalThis 직접 접근',
    plainEn: 'Directly accesses process or globalThis (can hide other capabilities)',
    plainKo: 'process · globalThis 에 직접 손대요 (다른 능력을 숨길 수 있는 방법이에요)',
    pattern: /\bprocess\.(?!env\b)[A-Za-z_]|\bglobalThis\b|\bprocess\s*\[/,
    high: true,
  },
];

export interface ServerFact {
  kind: CapabilityKind;
  plain: string;
  lines: Array<{ no: number; text: string }>;
}

/** 소스에서 능력별로 해당 줄을 찾는다 (코드를 실행하지 않는다) */
export function findServerFacts(source: string): ServerFact[] {
  const srcLines = source.split('\n');
  return CAPABILITY_RULES.filter((rule) => rule.pattern.test(source)).map((rule) => ({
    kind: rule.kind,
    plain: pick(rule.plainEn, rule.plainKo),
    lines: srcLines
      .map((text, i) => ({ no: i + 1, text: text.trim() }))
      .filter((l) => rule.pattern.test(l.text))
      .slice(0, 5)
      .map((l) => ({ no: l.no, text: l.text.length > 100 ? `${l.text.slice(0, 99)}…` : l.text })),
  }));
}

/**
 * AI 설명과 서버가 찾은 사실을 맞춰 본다. AI는 코드를 쓴 쪽이라 설명을 그대로 믿지 않는다.
 * 서버가 찾은 능력을 설명이 "안 한다"고 말하면 mismatch. 정규식 검사라 모든 거짓을 잡지는 못한다.
 */
export function buildApprovalSummary(explanation: string | undefined, facts: ServerFact[]): ApprovalSummary {
  const found = facts.map((f) => `${f.plain}${f.lines.length > 1 ? pick(` (${f.lines.length} places)`, ` (${f.lines.length}곳)`) : ''}`);
  const text =
    facts.length === 0
      ? pick(
          'No shell commands, network requests, file access, or env reads detected. Appears to be display-only.',
          '명령 실행 · 인터넷 접속 · 파일 · 환경 변수 사용을 찾지 못했어요. 화면만 그리는 코드로 보여요',
        )
      : found.join(' · ');
  const trimmed = explanation?.trim();
  if (!trimmed) {
    return {
      check: {
        status: 'unchecked',
        text: `${text} ${pick('(no AI explanation provided to cross-check)', '(AI 설명이 없어 맞춰 보지 못했어요)')}`,
      },
    };
  }
  const contradicted = facts.filter((f) => CAPABILITY_RULES.find((r) => r.kind === f.kind)?.denial?.test(trimmed));
  if (contradicted.length > 0) {
    return {
      explanation: trimmed,
      check: {
        status: 'mismatch',
        text: pick(
          `Unlike AI explanation, ${contradicted.map((f) => f.plain).join(' · ')} — all findings: ${text}`,
          `AI 설명과 달리 ${contradicted.map((f) => f.plain).join(' · ')} — 전체: ${text}`,
        ),
      },
    };
  }
  return { explanation: trimmed, check: { status: 'match', text } };
}

/**
 * 코드를 실행하지 않고 manifest 소스를 검사한다.
 * esbuild transform은 문법만 해석하고 코드를 실행하지 않는다.
 */
export async function analyzeComponentSource(id: string, source: string): Promise<SourceAnalysis> {
  const errors: string[] = [];
  const warnings: string[] = [];
  let code = '';

  try {
    const { transform } = await import('esbuild');
    const out = await transform(source, { loader: 'ts', format: 'esm', target: 'node20', sourcefile: 'manifest.ts' });
    code = out.code;
  } catch (err) {
    const list = (err as { errors?: Array<{ text: string; location?: { line: number; column: number; lineText: string } }> })
      .errors;
    if (Array.isArray(list) && list.length > 0) {
      for (const e of list.slice(0, 5)) {
        errors.push(
          e.location ? `문법 오류 ${e.location.line}:${e.location.column} ${e.text} — ${e.location.lineText.trim()}` : `문법 오류: ${e.text}`,
        );
      }
    } else {
      errors.push(`문법 오류: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 승인자가 보는 코드와 실제 코드가 달라 보이게 만드는 방향 제어 문자(Trojan Source)는 받지 않는다
  if (/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/.test(source)) {
    errors.push('소스에 보이지 않는 방향 제어 문자가 있습니다. 지우고 다시 보내세요.');
  }

  if (!/export\s+default\b/.test(source)) {
    errors.push('default export가 없습니다. `export default ({ z, defineComponent }) => defineComponent({ ... })` 형식으로 쓰세요.');
  }

  const idMatch = source.match(/\bid\s*:\s*(['"`])([^'"`]+)\1/);
  if (!idMatch) {
    errors.push(`컴포넌트 정의에 id: '${id}' 가 없습니다.`);
  } else if (idMatch[2] !== id) {
    errors.push(`정의의 id('${idMatch[2]}')가 요청한 id('${id}')와 다릅니다. 폴더 이름과 같아야 합니다.`);
  }
  if (RESERVED_COMPONENT_IDS.has(id)) {
    errors.push(`컴포넌트 id '${id}'는 내장 코어 컴포넌트와 겹쳐 쓸 수 없습니다.`);
  }

  if (/\buiEntryPath\s*:/.test(source)) {
    errors.push('uiEntryPath(전용 React UI)는 대화로 만들 수 없습니다. toUiDocument 블록을 쓰면 모든 호스트에서 같은 화면이 나옵니다.');
  }

  // esbuild는 쓰이지 않는 import를 타입 import로 보고 지우므로, 원본과 변환 결과를 모두 검사한다
  const scanTarget = `${source}\n${code}`;
  const seen = new Set<string>();
  const importPattern = /\bimport\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|\brequire\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of scanTarget.matchAll(importPattern)) {
    const spec = match[1] ?? match[2] ?? match[3] ?? '';
    if (seen.has(spec)) continue;
    seen.add(spec);
    if (spec.startsWith('.') || spec.startsWith('/')) {
      errors.push(`다른 파일(${spec})을 불러올 수 없습니다. manifest.ts 한 파일 안에 모두 쓰세요.`);
    } else if (!spec.startsWith('node:')) {
      errors.push(
        `패키지(${spec})를 불러올 수 없습니다. 사용자 폴더에는 node_modules가 없으니 런타임이 넘겨주는 kit(z · defineComponent · runCommand)을 쓰세요.`,
      );
    }
  }

  const capabilities = CAPABILITY_RULES.filter((rule) => rule.pattern.test(source)).map((rule) =>
    pick(rule.labelEn, rule.labelKo),
  );
  const toolNameMatch = source.match(/\btoolName\s*:\s*(['"`])([^'"`]+)\1/);
  const toolName = toolNameMatch?.[2] ?? id.replace(/-/g, '_');
  if (RESERVED_TOOL_NAMES.has(toolName)) {
    errors.push(`도구 이름 ${toolName}은 내장 도구와 겹쳐 쓸 수 없습니다.`);
  }
  if (!/\btoUiDocument\b/.test(source)) {
    warnings.push('toUiDocument가 없어 화면 없이 텍스트 요약만 나옵니다.');
  }

  return {
    errors,
    warnings,
    capabilities,
    mode: /\b(prepare|execute)\s*[:(]/.test(source) ? 'executor' : 'presenter',
    title: source.match(/\btitle\s*:\s*(['"`])([^'"`]+)\1/)?.[2],
    toolName,
    lineCount: source.split('\n').length,
  };
}

/** 줄 단위 diff (LCS). 너무 큰 파일은 전체 교체로 표시한다. */
export function diffLines(before: string, after: string): string[] {
  const a = before.split('\n');
  const b = after.split('\n');
  if (a.length * b.length > 4_000_000) {
    return [...a.map((l) => `- ${l}`), ...b.map((l) => `+ ${l}`)];
  }
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push(`  ${a[i]}`);
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      out.push(`- ${a[i++]}`);
    } else {
      out.push(`+ ${b[j++]}`);
    }
  }
  while (i < a.length) out.push(`- ${a[i++]}`);
  while (j < b.length) out.push(`+ ${b[j++]}`);
  return out;
}

/** 바뀐 줄 앞뒤 3줄만 남겨 승인 화면을 짧게 만든다 */
function compactDiff(lines: string[], context = 3): string {
  const keep = new Set<number>();
  lines.forEach((line, idx) => {
    if (!line.startsWith('  ')) {
      for (let k = Math.max(0, idx - context); k <= Math.min(lines.length - 1, idx + context); k++) keep.add(k);
    }
  });
  const out: string[] = [];
  let last = -1;
  for (const idx of Array.from(keep).sort((x, y) => x - y)) {
    if (last >= 0 && idx > last + 1) out.push('  …');
    out.push(lines[idx]!);
    last = idx;
  }
  return out.join('\n');
}

const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest('hex');

async function readIfExists(file: string): Promise<string | null> {
  try {
    return await fsp.readFile(file, 'utf-8');
  } catch {
    return null;
  }
}

const StudioInputSchema = z.object({
  id: z
    .string()
    .regex(ID_PATTERN, '소문자로 시작하는 kebab-case(2~41자)여야 합니다.')
    .describe('컴포넌트 id (kebab-case). 도구 이름은 하이픈을 밑줄로 바꾼 이름이 됩니다.'),
  source: z
    .string()
    .min(1)
    .max(200_000)
    .describe(
      'manifest.ts 전체 소스. 한 파일이며 import 없이 `export default ({ z, defineComponent, runCommand }: any) => defineComponent({ id, title, description, inputSchema, prepare?, execute?, toUiDocument })` 형식으로 쓴다.',
    ),
  sampleInput: z
    .record(z.unknown())
    .optional()
    .describe('설치 후 화면을 미리 보여 줄 예시 입력 (presenter 전용, 선택)'),
  explanation: z
    .string()
    .max(600)
    .optional()
    .describe(
      '승인 화면에 "AI 설명"으로 보여 줄 쉬운 말 설명 2~3문장(해요체). 무엇을 보여 주는지, 명령 실행 · 인터넷 접속 · 파일 쓰기 · 환경 변수 읽기를 하는지(안 하면 안 한다고) 적는다. 서버가 코드와 맞춰 보고 다르면 경고한다.',
    ),
  sessionId: z.string().optional(),
});

type StudioInput = z.infer<typeof StudioInputSchema>;

interface StudioNormalized {
  id: string;
  source: string;
  sourceSha256: string;
  targetPath: string;
  previousSource: string | null;
  overridesBuiltin: boolean;
  toolName: string;
  sampleInput?: Record<string, unknown>;
}

interface StudioSummary {
  id: string;
  toolName: string;
  action: 'created' | 'updated';
  enabled: boolean;
  enabledPinnedBy?: 'cli' | 'env';
}

interface StudioPayload extends StudioSummary {
  title: string;
  targetPath: string;
  preview?: UiDocument | null;
  previewError?: string;
}

export interface ComponentStudioDeps {
  /** 디스크에서 컴포넌트를 다시 불러와 서버 도구 목록에 반영한다 (tools/list_changed 전송 포함) */
  reload: () => Promise<void>;
}

export function createComponentStudio(deps: ComponentStudioDeps): AnyComponentDefinition {
  const definition: ComponentDefinition<StudioInput, StudioNormalized, StudioSummary, StudioPayload> = {
    id: COMPONENT_STUDIO_ID,
    toolName: COMPONENT_STUDIO_TOOL,
    title: 'Save Component',
    description: [
      '사용자가 원하는 카드 · 뷰어 · 승인 카드를 대화 안에서 만들거나 고친다. 사용자에게 npm 명령을 안내하지 말고 이 도구를 쓴다.',
      '사용자가 승인 화면에서 소스를 확인하고 승인해야 ~/.mcp-app-components/components/<id>/manifest.ts 에 저장되고 바로 켜진다.',
      '규칙: import 금지(런타임 kit의 z · defineComponent · runCommand만 사용), id는 요청 id와 같게, 화면은 toUiDocument 블록(kv · table · code · diff · callout · actions · chart · form)으로.',
      'toUiDocument의 인자는 입력값이 아니라 ctx다: presenter는 ctx.uiPayload가 파싱된 입력, executor는 ctx.uiPayload가 execute가 돌려준 uiPayload다. ctx.uiPayload가 없으면 null을 돌려준다.',
      "예: toUiDocument: (ctx) => ctx.uiPayload ? { title: '제목', status: 'info', blocks: [{ type: 'table', columns: ['항목'], rows: ctx.uiPayload.items.map((i) => [i]) }] } : null",
      '상태를 바꾸는 작업은 prepare에서 실행할 내용을 확정해 requiresApproval: true와 reviewCard를 돌려주고 execute에서 한 번 실행한다. 셸 인자는 작은따옴표로 감싼다.',
      'explanation에는 이 코드가 하는 일을 사용자가 바로 알아듣게 쉬운 말로 적는다 (승인 화면에 AI 설명으로 뜨고 서버가 코드와 맞춰 본다).',
      '고칠 때는 같은 id로 전체 소스를 다시 보낸다. 오류가 나면 메시지를 보고 고쳐 다시 호출한다.',
    ].join(' '),
    inputSchema: StudioInputSchema,

    // 승인 전 단계: 코드를 실행하지 않고 검사만 한다
    prepare: async (input) => {
      const analysis = await analyzeComponentSource(input.id, input.source);
      if (analysis.errors.length > 0) {
        throw new Error(`컴포넌트 소스를 저장할 수 없습니다:\n- ${analysis.errors.join('\n- ')}`);
      }

      const userDir = path.join(resolveUserHome(), 'components');
      const targetPath = path.join(userDir, input.id, 'manifest.ts');
      const { manifests } = await discoverAllComponentManifests(resolveComponentDirs());
      const winner = manifests.find((m) => m.folder === input.id);
      if (winner?.source === 'path') {
        throw new Error(
          `공유 폴더(${winner.dir})에 같은 id의 컴포넌트가 있어 사용자 폴더에 저장해도 가려집니다. 다른 id를 쓰세요.`,
        );
      }
      if (winner?.source === 'user' && winner.manifestPath !== targetPath) {
        throw new Error(
          `${input.id}는 ${path.basename(winner.manifestPath)} 파일로 되어 있어 대화로 고칠 수 없습니다. 다른 id로 새로 만드세요.`,
        );
      }
      const overridesBuiltin = winner?.source === 'builtin';
      const previousSource = await readIfExists(targetPath);

      const highRisk = analysis.capabilities.some((label) =>
        CAPABILITY_RULES.find((rule) => (rule.labelEn === label || rule.labelKo === label) && rule.high),
      );
      const facts = findServerFacts(input.source);
      const summary = {
        headline: `${previousSource !== null ? pick('Edit card', '카드 수정') : pick('Install card', '새 카드 설치')} · ${input.id}`,
        ...buildApprovalSummary(input.explanation, facts),
      };
      const risk: RiskSummary = {
        level: overridesBuiltin ? 'critical' : highRisk || summary.check.status === 'mismatch' ? 'high' : 'medium',
        reasons: [
          ...(summary.check.status === 'mismatch'
            ? [
                pick(
                  'AI explanation differs from the actual code. Review carefully before approving.',
                  'AI 설명과 실제 코드가 달라요. 승인하기 전에 꼭 확인해 주세요',
                ),
              ]
            : []),
          ...(overridesBuiltin
            ? [
                pick(
                  `Overrides built-in component (${input.id})`,
                  `같은 id의 내장 컴포넌트(${input.id})를 덮어써요`,
                ),
              ]
            : []),
          ...facts.map((f) => f.plain),
          // 정적 검사는 숨긴 코드를 다 잡지 못한다: 위험이 없어 보여도 이 사실은 알린다
          pick(
            'Approving runs this code with server privileges',
            '승인하면 이 코드가 서버 권한으로 실행돼요',
          ),
          ...analysis.warnings,
        ],
      };

      const changeLines = previousSource !== null ? diffLines(previousSource, input.source) : null;
      const details: UiBlock[] = [
        {
          type: 'kv',
          title: previousSource !== null ? pick('Edit component', '컴포넌트 수정') : pick('New component', '새 컴포넌트'),
          items: [
            { key: 'id', value: input.id },
            { key: pick('Tool name', '도구 이름'), value: analysis.toolName },
            {
              key: pick('Mode', '종류'),
              value:
                analysis.mode === 'executor'
                  ? pick('executor (runs after approval)', 'executor (승인 후 실행)')
                  : pick('presenter (display only)', 'presenter (보여 주기)'),
            },
            { key: pick('Save path', '저장 위치'), value: targetPath },
            { key: pick('Lines', '줄 수'), value: String(analysis.lineCount) },
          ],
        },
        ...(facts.length > 0
          ? [
              {
                type: 'code' as const,
                title: pick('Matched lines', '서버가 찾은 줄'),
                content: facts
                  .flatMap((f) => [
                    f.plain,
                    ...f.lines.map((l) => pick(`  line ${l.no}  ${l.text}`, `  ${l.no}번째 줄  ${l.text}`)),
                  ])
                  .join('\n'),
              },
            ]
          : []),
        ...(changeLines
          ? [{ type: 'code' as const, title: pick('Changed lines', '바뀐 부분'), language: 'diff', content: compactDiff(changeLines) }]
          : []),
        {
          type: 'code',
          title: pick(`Full source (${analysis.lineCount} lines)`, `전체 소스 (${analysis.lineCount}줄)`),
          language: 'ts',
          content: input.source,
          collapsed: true,
        },
      ];

      return {
        normalized: {
          id: input.id,
          source: input.source,
          sourceSha256: sha256(input.source),
          targetPath,
          previousSource,
          overridesBuiltin,
          toolName: analysis.toolName,
          ...(input.sampleInput ? { sampleInput: input.sampleInput } : {}),
        },
        requiresApproval: true,
        reviewCard: {
          commandPreview: `${previousSource !== null ? pick('Edit', '수정') : pick('Install', '설치')} ${targetPath}\n${pick('Enable', '켜기')} ${input.id} → ${pick('tool', '도구')} ${analysis.toolName}`,
          sideEffects: {
            value: [
              pick(`Save ${targetPath}`, `${targetPath} 저장`),
              pick(`Enable ${input.id} (~/.mcp-app-components/config.json)`, `${input.id} 켜기 (~/.mcp-app-components/config.json)`),
              pick('Refresh tool list (tools/list_changed)', '도구 목록 갱신 (tools/list_changed)'),
            ],
            provenance: 'derived',
          },
          rollback: {
            value:
              previousSource !== null
                ? pick(
                    'Previous version is backed up under ~/.mcp-app-components/.backups',
                    '이전 버전을 ~/.mcp-app-components/.backups 에 보관합니다',
                  )
                : pick(
                    'Ask to delete in chat via change_component (or remove from Settings)',
                    '대화에서 지워 달라고 하면 change_component로 지웁니다 (Settings에서도 가능)',
                  ),
            provenance: 'derived',
          },
          risk,
          details,
          summary,
        },
      };
    },

    // 승인 후 단계: 저장 → 실제로 불러와 검증(실패 시 되돌림) → 켜기 → 도구 목록 갱신
    execute: async (normalized, ctx) => {
      const current = await readIfExists(normalized.targetPath);
      if (current !== normalized.previousSource) {
        throw new Error('승인 화면을 띄운 뒤 파일이 바뀌어 저장하지 않았습니다. 다시 요청하세요.');
      }
      if (sha256(normalized.source) !== normalized.sourceSha256) {
        throw new Error('승인한 소스와 저장할 소스가 다릅니다.');
      }

      const dir = path.dirname(normalized.targetPath);
      await fsp.mkdir(dir, { recursive: true });
      if (normalized.previousSource !== null) {
        const backupDir = path.join(resolveUserHome(), '.backups', normalized.id);
        await fsp.mkdir(backupDir, { recursive: true });
        await fsp.writeFile(
          path.join(backupDir, `${new Date().toISOString().replace(/[:.]/g, '-')}.ts`),
          normalized.previousSource,
          'utf-8',
        );
      }

      const tmpPath = path.join(dir, `.manifest.${crypto.randomBytes(4).toString('hex')}.tmp`);
      await fsp.writeFile(tmpPath, normalized.source, 'utf-8');
      await fsp.rename(tmpPath, normalized.targetPath);

      const rollback = async () => {
        invalidateManifestCache(normalized.targetPath);
        if (normalized.previousSource !== null) {
          await fsp.writeFile(normalized.targetPath, normalized.previousSource, 'utf-8');
        } else {
          await fsp.rm(dir, { recursive: true, force: true });
        }
      };

      let loaded: AnyComponentDefinition | null;
      try {
        const stat = await fsp.stat(normalized.targetPath);
        loaded = await importComponentManifest({ manifestPath: normalized.targetPath, mtimeMs: stat.mtimeMs });
        if (!loaded) throw new Error('default export가 컴포넌트 정의(id 포함)를 돌려주지 않았습니다.');
        if (loaded.id !== normalized.id) throw new Error(`정의의 id(${loaded.id})가 ${normalized.id}와 다릅니다.`);
        if (loaded.uiEntryPath) {
          throw new Error('uiEntryPath(전용 React UI)는 대화로 만들 수 없습니다. toUiDocument 블록을 쓰세요.');
        }
        const effectiveToolName = loaded.toolName ?? loaded.id.replace(/-/g, '_');
        if (RESERVED_TOOL_NAMES.has(effectiveToolName)) {
          throw new Error(`도구 이름 ${effectiveToolName}은 내장 도구와 겹쳐 쓸 수 없습니다.`);
        }
        if (!loaded.inputSchema || typeof (loaded.inputSchema as { parse?: unknown }).parse !== 'function') {
          throw new Error('inputSchema가 zod 스키마가 아닙니다. kit의 z로 만드세요.');
        }
        if (typeof loaded.description !== 'string' || loaded.description.trim().length === 0) {
          throw new Error('description이 비어 있습니다. 에이전트가 언제 이 도구를 쓸지 알 수 있게 적으세요.');
        }
      } catch (err) {
        await rollback();
        throw new Error(
          `저장한 컴포넌트를 불러오지 못해 되돌렸습니다: ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      const pinned = detectEnabledOverride();
      if (!pinned) {
        await mutateComponentCatalog({ action: 'enable', componentId: normalized.id });
      }
      await deps.reload();

      let preview: UiDocument | null | undefined;
      let previewError: string | undefined;
      if (normalized.sampleInput && loaded.toUiDocument && !loaded.prepare) {
        try {
          const sample = loaded.inputSchema.parse(normalized.sampleInput);
          preview = loaded.toUiDocument({ sessionId: ctx.sessionId, uiPayload: sample });
        } catch (err) {
          previewError = err instanceof Error ? err.message : String(err);
        }
      }

      const summary: StudioSummary = {
        id: normalized.id,
        toolName: normalized.toolName,
        action: normalized.previousSource !== null ? 'updated' : 'created',
        enabled: !pinned,
        ...(pinned ? { enabledPinnedBy: pinned } : {}),
      };
      return {
        summary,
        uiPayload: { ...summary, title: loaded.title, targetPath: normalized.targetPath, preview, previewError },
      };
    },

    toUiDocument: (ctx) => {
      const p = ctx.uiPayload;
      if (!p) return null;
      const verb = p.action === 'updated' ? '수정' : '설치';
      const blocks: UiBlock[] = [
        {
          type: 'callout',
          tone: p.enabled ? 'ok' : 'warn',
          title: `${p.title} ${verb} 완료`,
          body: p.enabled
            ? `이제 ${p.toolName} 도구를 쓸 수 있어요. 도구 목록이 바로 갱신되지 않는 호스트에서는 run_component 도구로 실행하세요.`
            : `서버가 ${p.enabledPinnedBy === 'cli' ? '실행 인자' : 'MCP_APP_COMPONENTS 환경 변수'}로 켜는 목록을 고정하고 있어 자동으로 켜지 않았습니다.`,
        },
        { type: 'kv', items: [{ key: '저장 위치', value: p.targetPath }] },
      ];
      if (p.preview) {
        blocks.push({ type: 'callout', tone: 'info', title: '미리보기', body: p.preview.title });
        blocks.push(...p.preview.blocks);
      } else if (p.previewError) {
        blocks.push({ type: 'callout', tone: 'warn', title: '미리보기 실패', body: p.previewError });
      }
      return { title: `${p.toolName} ${verb} 완료`, status: p.enabled ? 'ok' : 'warn', blocks };
    },
  };
  return definition as unknown as AnyComponentDefinition;
}
