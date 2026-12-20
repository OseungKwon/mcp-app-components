import {
  inspectHostname,
  safeFetch,
  SENSITIVE_HEADER_NAMES,
  SENSITIVE_QUERY_PARAM_NAMES,
  type ExecutionContext,
  type PreparedAction,
  type SecretVaultHandle,
} from '@agent-ui/core-runtime';
import { buildCurlSnippet, parseCurlCommand } from './parser.js';
import type { CurlInput, CurlSummary, CurlUiPayload, NormalizedCurlRequest } from './schema.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function prepareCurlAction(
  input: CurlInput,
  ctx: ExecutionContext,
): Promise<PreparedAction<NormalizedCurlRequest>> {
  if (Boolean(input.rawCommand) === Boolean(input.structuredRequest)) {
    throw new Error('rawCommand 또는 structuredRequest 중 정확히 하나를 입력해야 합니다.');
  }
  let normalized: NormalizedCurlRequest;

  if (input.rawCommand) {
    normalized = parseCurlCommand(input.rawCommand);
  } else {
    const sr = input.structuredRequest!;
    const u = new URL(sr.url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw new Error(`허용되지 않는 프로토콜입니다: ${u.protocol}`);
    }
    const queryParams =
      sr.queryParams ??
      (() => {
        const list: Array<{ key: string; value: string; enabled: boolean }> = [];
        u.searchParams.forEach((value, key) => list.push({ key, value, enabled: true }));
        return list;
      })();
    const headers = sr.headers ?? [];
    const baseUrl = `${u.origin}${u.pathname}`;
    const method = sr.method.toUpperCase();
    normalized = {
      method,
      baseUrl,
      origin: u.origin,
      queryParams,
      headers,
      body: sr.body,
      followRedirects: sr.followRedirects,
      warnings: [],
      rawCurl: buildCurlSnippet(method, baseUrl, queryParams, headers, sr.body, sr.followRedirects),
    };
  }

  const inspection = await inspectHostname(new URL(normalized.baseUrl).hostname);
  if (inspection.classification === 'hard_blocked') {
    throw new Error(`SSRF 차단: 메타데이터 또는 금지된 IP 대역(${inspection.hostname})으로 요청할 수 없습니다.`);
  }

  // 민감 헤더/쿼리/userinfo를 SecretVault에 저장하고 secretRefId를 바인딩한다.
  // UI 재전송 시 이미 secretRefId가 붙어온 마스킹 항목('••••••••')은 재저장하지 않고 기존 참조를 유지한다.
  for (const h of normalized.headers) {
    if (h.enabled && !h.secretRefId && SENSITIVE_HEADER_NAMES.has(h.key.toLowerCase()) && h.value) {
      h.secretRefId = ctx.vault.store({
        key: `header:${h.key}`,
        value: h.value,
        scopeOrigin: normalized.origin,
      });
    }
  }
  for (const q of normalized.queryParams) {
    if (q.enabled && !q.secretRefId && SENSITIVE_QUERY_PARAM_NAMES.has(q.key.toLowerCase()) && q.value) {
      q.secretRefId = ctx.vault.store({
        key: `query:${q.key}`,
        value: q.value,
        scopeOrigin: normalized.origin,
      });
    }
  }
  const baseUrlObj = new URL(normalized.baseUrl);
  if (baseUrlObj.username || baseUrlObj.password) {
    ctx.vault.store({
      key: 'url:userinfo',
      value: `${baseUrlObj.username}:${baseUrlObj.password}`,
      scopeOrigin: normalized.origin,
    });
  }

  const reasons: string[] = [];
  let level: 'low' | 'medium' | 'high' | 'critical' = 'low';

  if (inspection.classification === 'private_requires_approval') {
    normalized.allowPrivateApproved = true;
    reasons.push(`사설/루프백 네트워크(${inspection.hostname}) 접근 요청입니다.`);
    level = 'high';
  } else {
    normalized.allowPrivateApproved = false;
  }
  if (STATE_CHANGING_METHODS.has(normalized.method)) {
    reasons.push(`상태를 변경하는 ${normalized.method} 요청입니다.`);
    if (normalized.method === 'DELETE') level = 'critical';
    else if (level === 'low') level = 'medium';
  }

  if (reasons.length > 0) {
    return {
      normalized,
      requiresApproval: true,
      reviewCard: {
        commandPreview: normalized.rawCurl,
        sideEffects: {
          value: [
            `대상 Origin: ${normalized.origin}`,
            `HTTP 메서드: ${normalized.method}`,
            ...(inspection.resolvedIps.length > 0
              ? [`해석된 IP: ${inspection.resolvedIps.join(', ')}`]
              : []),
          ],
          provenance: inspection.resolvedIps.length > 0 ? 'verified' : 'derived',
          sourceLabel: 'DNS & Allowlist Parser',
        },
        rollback: {
          value: null,
          provenance: 'unavailable',
          sourceLabel: 'HTTP 요청 일반 롤백 불가',
        },
        risk: { level, reasons },
      },
    };
  }

  return { normalized, requiresApproval: false };
}

export async function executeCurlAction(
  normalized: NormalizedCurlRequest,
  ctx: ExecutionContext,
): Promise<{ summary: CurlSummary; uiPayload: CurlUiPayload }> {
  const url = new URL(normalized.baseUrl);
  for (const q of normalized.queryParams) {
    if (q.enabled && q.key) {
      const val = q.secretRefId ? ctx.vault.resolve(q.secretRefId, normalized.origin) ?? '' : q.value;
      if (val !== '' || !q.secretRefId) {
        url.searchParams.append(q.key, val);
      }
    }
  }

  const originRevokedFields = ctx.vault.revokeByOriginMismatch(normalized.origin);
  const requestHeaders: Array<[string, string]> = [];
  for (const h of normalized.headers) {
    if (!h.enabled || !h.key) continue;
    const val = h.secretRefId ? ctx.vault.resolve(h.secretRefId, normalized.origin) : h.value;
    if (val === null) continue;
    requestHeaders.push([h.key, val]);
  }

  const res = await safeFetch(url.toString(), {
    method: normalized.method,
    headers: requestHeaders,
    body: normalized.body,
    followRedirects: normalized.followRedirects,
    allowPrivateApproved: Boolean(normalized.allowPrivateApproved),
  });

  // 응답 Set-Cookie 등 민감 헤더는 SecretVault에 격리
  for (const [k, v] of res.headers) {
    if (SENSITIVE_HEADER_NAMES.has(k.toLowerCase()) && v) {
      ctx.vault.store({ key: `response:${k}`, value: v, scopeOrigin: normalized.origin });
    }
  }

  let bodyJson: unknown | null = null;
  try {
    bodyJson = JSON.parse(res.bodyText);
  } catch {
    bodyJson = null;
  }

  const warnings = [...normalized.warnings, ...res.warnings];
  const maskedFields = ctx.vault.listMaskedKeys();

  const summary: CurlSummary = {
    method: normalized.method,
    origin: normalized.origin,
    path: url.pathname,
    status: res.status,
    statusText: res.statusText,
    durationMs: res.durationMs,
    sizeBytes: res.sizeBytes,
    isTruncated: res.isTruncated,
    warningCount: warnings.length,
    maskedFieldCount: maskedFields.length,
  };

  const uiPayload: CurlUiPayload = {
    request: {
      method: normalized.method,
      baseUrl: normalized.baseUrl,
      queryParams: normalized.queryParams.map((q) => ({
        ...q,
        masked: SENSITIVE_QUERY_PARAM_NAMES.has(q.key.toLowerCase()),
      })),
      headers: normalized.headers.map((h) => ({
        ...h,
        masked: SENSITIVE_HEADER_NAMES.has(h.key.toLowerCase()),
      })),
      body: normalized.body ?? '',
      rawCurl: normalized.rawCurl,
      followRedirects: normalized.followRedirects,
    },
    response: {
      finalUrl: res.finalUrl,
      status: res.status,
      statusText: res.statusText,
      durationMs: res.durationMs,
      sizeBytes: res.sizeBytes,
      isTruncated: res.isTruncated,
      headers: res.headers.map(([key, value]) => ({
        key,
        value,
        enabled: true,
        masked: SENSITIVE_HEADER_NAMES.has(key.toLowerCase()),
      })),
      bodyRaw: res.bodyText,
      bodyJson,
    },
    warnings,
    security: {
      maskedFields,
      originRevokedFields,
    },
  };

  return { summary, uiPayload };
}

export function redactCurlOutput(payload: CurlUiPayload, vault: SecretVaultHandle): CurlUiPayload {
  const maskHeaderList = <T extends { key: string; value: string; masked?: boolean }>(list: T[]): T[] =>
    list.map((item) => ({
      ...item,
      value: item.masked ? '••••••••' : vault.maskText(item.value),
    }));

  const maskedBodyRaw = vault.maskText(payload.response.bodyRaw);
  let maskedBodyJson: unknown | null = payload.response.bodyJson;
  if (maskedBodyJson !== null) {
    try {
      maskedBodyJson = JSON.parse(vault.maskText(JSON.stringify(maskedBodyJson)));
    } catch {
      maskedBodyJson = null;
    }
  }

  return {
    ...payload,
    request: {
      ...payload.request,
      queryParams: maskHeaderList(payload.request.queryParams),
      headers: maskHeaderList(payload.request.headers),
      rawCurl: vault.maskText(payload.request.rawCurl),
      body: vault.maskText(payload.request.body),
    },
    response: {
      ...payload.response,
      headers: maskHeaderList(payload.response.headers),
      bodyRaw: maskedBodyRaw,
      bodyJson: maskedBodyJson,
    },
  };
}
