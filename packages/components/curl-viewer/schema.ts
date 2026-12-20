import { z } from 'zod';

export const keyValueEntrySchema = z.object({
  key: z.string(),
  value: z.string(),
  enabled: z.boolean().default(true),
  secretRefId: z.string().optional(),
});

export const structuredRequestSchema = z.object({
  method: z.string().min(1).default('GET'),
  url: z.string().url(),
  queryParams: z.array(keyValueEntrySchema).optional(),
  headers: z.array(keyValueEntrySchema).optional(),
  body: z.string().optional(),
  followRedirects: z.boolean().default(false),
});

/**
 * 주의: confirmed 플래그는 절대 LLM 스키마에 노출하지 않는다 (설계서 v2.2 §3.2).
 * MCP 호스트/UI 호환성을 위해 최상위 ZodObject를 유지하고,
 * rawCommand 와 structuredRequest 중 정확히 1개 필수 규칙은 prepareCurlAction 에서 검증한다.
 */
export const curlInputSchema = z.object({
  rawCommand: z.string().min(1).optional(),
  structuredRequest: structuredRequestSchema.optional(),
  sessionId: z.string().optional(),
});

export type CurlInput = z.infer<typeof curlInputSchema>;

/** structuredContent (모델 + UI 공유 압축 요약) */
export const curlSummarySchema = z.object({
  method: z.string(),
  origin: z.string(),
  path: z.string(),
  status: z.number(),
  statusText: z.string(),
  durationMs: z.number(),
  sizeBytes: z.number(),
  isTruncated: z.boolean(),
  warningCount: z.number(),
  maskedFieldCount: z.number(),
});

export type CurlSummary = z.infer<typeof curlSummarySchema>;

export interface NormalizedCurlRequest {
  method: string;
  baseUrl: string;
  origin: string;
  queryParams: Array<{ key: string; value: string; enabled: boolean; secretRefId?: string }>;
  headers: Array<{ key: string; value: string; enabled: boolean; secretRefId?: string }>;
  body?: string;
  followRedirects: boolean;
  warnings: string[];
  rawCurl: string;
  /** prepare 단계에서 사설/루프백 IP로 판별되어 승인 게이트를 거친 경우에만 true */
  allowPrivateApproved?: boolean;
}

export interface CurlUiPayload {
  request: {
    method: string;
    baseUrl: string;
    queryParams: Array<{ key: string; value: string; enabled: boolean; masked?: boolean; secretRefId?: string }>;
    headers: Array<{ key: string; value: string; enabled: boolean; masked?: boolean; secretRefId?: string }>;
    body: string;
    rawCurl: string;
    followRedirects: boolean;
  };
  response: {
    finalUrl: string;
    status: number;
    statusText: string;
    durationMs: number;
    sizeBytes: number;
    isTruncated: boolean;
    headers: Array<{ key: string; value: string; enabled: boolean; masked?: boolean }>;
    bodyRaw: string;
    bodyJson: unknown | null;
  };
  warnings: string[];
  security: {
    maskedFields: string[];
    originRevokedFields: string[];
  };
}
