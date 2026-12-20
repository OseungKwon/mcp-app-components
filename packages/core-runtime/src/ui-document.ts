import { z } from 'zod';
import type { UiDocument } from './protocol.js';

export const UiToneSchema = z.enum(['ok', 'warn', 'error', 'info']);
export const UiColorSchema = z.enum(['green', 'amber', 'red', 'blue', 'purple', 'cyan']);
export const UiTagToneSchema = z.enum(['green', 'amber', 'red', 'blue', 'purple', 'gray']);

export const UiTagSchema = z.object({
  label: z.string().min(1).max(40),
  tone: UiTagToneSchema.optional(),
});

export const UiChartSeriesSchema = z.object({
  label: z.string().min(1).max(40),
  color: UiColorSchema.optional(),
  values: z.array(z.number()).min(1).max(200),
});

export const UiChartBlockSchema = z.object({
  type: z.literal('chart'),
  title: z.string().min(1).max(80),
  unit: z.string().max(16).optional(),
  series: z.array(UiChartSeriesSchema).min(1).max(6),
});

export const UiKvItemSchema = z.object({
  key: z.string().min(1).max(60),
  value: z.string(),
  tone: z.enum(['ok', 'warn', 'error', 'info', 'muted']).optional(),
  masked: z.boolean().optional(),
});

export const UiKvBlockSchema = z.object({
  type: z.literal('kv'),
  title: z.string().max(80).optional(),
  items: z.array(UiKvItemSchema).min(1).max(40),
});

export const UiTableBlockSchema = z.object({
  type: z.literal('table'),
  title: z.string().max(80).optional(),
  columns: z.array(z.string().min(1)).min(1).max(12),
  rows: z.array(z.array(z.string())).max(100),
});

export const UiCodeBlockSchema = z.object({
  type: z.literal('code'),
  title: z.string().max(80).optional(),
  language: z.string().max(24).optional(),
  content: z.string(),
});

export const UiDiffBlockSchema = z.object({
  type: z.literal('diff'),
  title: z.string().max(80).optional(),
  lines: z.array(z.string()).min(1).max(200),
});

export const UiCalloutBlockSchema = z.object({
  type: z.literal('callout'),
  tone: UiToneSchema.default('info'),
  title: z.string().max(80).optional(),
  body: z.string().min(1),
});

export const UiActionButtonSchema = z.object({
  id: z.string().min(1).max(60),
  label: z.string().min(1).max(60),
  tone: z.enum(['primary', 'danger', 'default']).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

export const UiActionsBlockSchema = z.object({
  type: z.literal('actions'),
  title: z.string().max(80).optional(),
  buttons: z.array(UiActionButtonSchema).min(1).max(12),
});

export const UiFormFieldSchema = z.object({
  name: z.string().min(1).max(60),
  label: z.string().min(1).max(80),
  kind: z.enum(['text', 'textarea', 'select', 'checkbox']).optional(),
  placeholder: z.string().max(120).optional(),
  defaultValue: z.string().max(500).optional(),
  options: z.array(z.string().min(1)).max(50).optional(),
  required: z.boolean().optional(),
});

export const UiFormBlockSchema = z.object({
  type: z.literal('form'),
  title: z.string().max(80).optional(),
  actionId: z.string().min(1).max(60),
  submitLabel: z.string().max(40).optional(),
  fields: z.array(UiFormFieldSchema).min(1).max(20),
});

export const UiBlockSchema = z.discriminatedUnion('type', [
  UiChartBlockSchema,
  UiKvBlockSchema,
  UiTableBlockSchema,
  UiCodeBlockSchema,
  UiDiffBlockSchema,
  UiCalloutBlockSchema,
  UiActionsBlockSchema,
  UiFormBlockSchema,
]);

export const UiDocumentSchema = z.object({
  title: z.string().min(1).max(120).describe('UI 상단 제목 (예: Datadog · checkout-api Latency & Errors)'),
  subtitle: z.string().max(160).optional().describe('보조 설명 또는 시간 범위 (예: last 1h · prod-ap-northeast-2)'),
  status: UiToneSchema.optional().describe('전체 상태 배지 (ok | warn | error | info)'),
  tags: z.array(UiTagSchema).max(10).optional().describe('우측/상단 태그 배지 목록'),
  meta: z
    .array(
      z.object({
        key: z.string().min(1).max(40),
        value: z.string().max(120),
      }),
    )
    .max(16)
    .optional()
    .describe('Overview 패인에 표시할 핵심 메타데이터'),
  blocks: z.array(UiBlockSchema).min(1).max(24).describe('렌더링할 선언형 UI 블록 목록'),
  sessionId: z.string().optional().describe('기존 UI 세션을 갱신할 때 사용할 세션 ID'),
});

/**
 * MCP 호스트(Gemini/Antigravity 등)의 Tool JSON Schema 호환성을 위해
 * anyOf/oneOf 없이 평탄화된 입력 스키마를 노출하고, 런타임에서 UiDocumentSchema로 엄격 검증한다.
 */
export const UiBlockInputSchema = z.object({
  type: z
    .enum(['chart', 'kv', 'table', 'code', 'diff', 'callout', 'actions', 'form'])
    .optional()
    .describe('블록 유형 (생략 시 필드로 자동 추론)'),
  title: z.string().max(80).optional(),
  unit: z.string().max(16).optional().describe('chart 전용 단위 (예: ms, req/s)'),
  series: z.array(UiChartSeriesSchema).min(1).max(6).optional().describe('chart 전용 시계열 데이터'),
  items: z.array(UiKvItemSchema).min(1).max(40).optional().describe('kv 전용 항목 목록'),
  columns: z.array(z.string().min(1)).min(1).max(12).optional().describe('table 전용 컬럼 목록'),
  rows: z.array(z.array(z.string())).max(100).optional().describe('table 전용 행 목록'),
  language: z.string().max(24).optional().describe('code 전용 언어 (예: json, log, sql)'),
  content: z.string().optional().describe('code 전용 본문'),
  lines: z.array(z.string()).min(1).max(200).optional().describe('diff 전용 라인 목록'),
  tone: UiToneSchema.optional().describe('callout 전용 톤 (ok | warn | error | info)'),
  body: z.string().optional().describe('callout 전용 본문'),
  buttons: z.array(UiActionButtonSchema).min(1).max(12).optional().describe('actions 전용 버튼 목록'),
  actionId: z.string().min(1).max(60).optional().describe('form 전용 제출 액션 ID'),
  submitLabel: z.string().max(40).optional().describe('form 전용 제출 버튼 텍스트'),
  fields: z.array(UiFormFieldSchema).min(1).max(20).optional().describe('form 전용 입력 필드 목록'),
});

export const UiDocumentInputSchema = z.object({
  title: z.string().min(1).max(120).describe('UI 상단 제목 (예: Datadog · checkout-api Latency & Errors)'),
  subtitle: z.string().max(160).optional().describe('보조 설명 또는 시간 범위 (예: last 1h · prod-ap-northeast-2)'),
  status: UiToneSchema.optional().describe('전체 상태 배지 (ok | warn | error | info)'),
  tags: z.array(UiTagSchema).max(10).optional().describe('우측/상단 태그 배지 목록'),
  meta: z
    .array(
      z.object({
        key: z.string().min(1).max(40),
        value: z.string().max(120),
      }),
    )
    .max(16)
    .optional()
    .describe('Overview 패인에 표시할 핵심 메타데이터'),
  blocks: z.array(UiBlockInputSchema).min(1).max(24).describe('렌더링할 선언형 UI 블록 목록'),
  sessionId: z.string().optional().describe('기존 UI 세션을 갱신할 때 사용할 세션 ID'),
});

function inferBlockType(block: Record<string, unknown>): Record<string, unknown> {
  if (typeof block.type === 'string' && block.type.length > 0) return block;
  if (Array.isArray(block.series)) return { ...block, type: 'chart' };
  if (Array.isArray(block.items)) return { ...block, type: 'kv' };
  if (Array.isArray(block.columns) || Array.isArray(block.rows)) return { ...block, type: 'table' };
  if (typeof block.content === 'string') return { ...block, type: 'code' };
  if (Array.isArray(block.lines)) return { ...block, type: 'diff' };
  if (Array.isArray(block.buttons)) return { ...block, type: 'actions' };
  if (Array.isArray(block.fields)) return { ...block, type: 'form' };
  if (typeof block.body === 'string') return { ...block, type: 'callout' };
  return block;
}

export function parseUiDocument(rawArgs: unknown): UiDocument {
  if (rawArgs && typeof rawArgs === 'object' && Array.isArray((rawArgs as { blocks?: unknown }).blocks)) {
    const obj = rawArgs as { blocks: unknown[] };
    const normalized = {
      ...obj,
      blocks: obj.blocks.map((b) =>
        b && typeof b === 'object' ? inferBlockType(b as Record<string, unknown>) : b,
      ),
    };
    return UiDocumentSchema.parse(normalized);
  }
  return UiDocumentSchema.parse(rawArgs);
}
