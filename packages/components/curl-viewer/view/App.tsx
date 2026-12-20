import {
  AlertBanner,
  ApprovalBar,
  JsonTree,
  KeyValueTable,
  useAgentUiBridge,
  type KeyValueRow,
} from '@agent-ui/ui-kit';
import { CodeEditor } from '@agent-ui/ui-kit/editor';
import React, { useEffect, useMemo, useState } from 'react';
import type { CurlSummary, CurlUiPayload } from '../schema.js';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

function buildUrlWithParams(baseUrl: string, params: KeyValueRow[]): string {
  try {
    const u = new URL(baseUrl);
    u.search = '';
    for (const p of params) {
      if (p.enabled && p.key) u.searchParams.append(p.key, p.value);
    }
    return u.toString();
  } catch {
    return baseUrl;
  }
}

export default function App() {
  const { mode, data, busy, error, syncedMessage, client, runAction } = useAgentUiBridge<
    CurlSummary,
    CurlUiPayload
  >('curl-viewer');

  const [method, setMethod] = useState('GET');
  const [urlInput, setUrlInput] = useState('https://httpbin.org/get');
  const [params, setParams] = useState<KeyValueRow[]>([]);
  const [headers, setHeaders] = useState<KeyValueRow[]>([]);
  const [body, setBody] = useState('');
  const [followRedirects, setFollowRedirects] = useState(false);
  const [reqTab, setReqTab] = useState<'params' | 'headers' | 'body' | 'curl'>('params');
  const [resTab, setResTab] = useState<'tree' | 'pretty' | 'raw' | 'headers'>('tree');

  const uiPayload = data?.uiPayload;

  useEffect(() => {
    if (!uiPayload) return;
    setMethod(uiPayload.request.method);
    setParams(uiPayload.request.queryParams);
    setHeaders(uiPayload.request.headers);
    setBody(uiPayload.request.body);
    setFollowRedirects(uiPayload.request.followRedirects);
    setUrlInput(buildUrlWithParams(uiPayload.request.baseUrl, uiPayload.request.queryParams));
  }, [uiPayload]);

  const handleUrlChange = (nextUrl: string) => {
    setUrlInput(nextUrl);
    try {
      const u = new URL(nextUrl);
      const nextParams: KeyValueRow[] = [];
      u.searchParams.forEach((value, key) => nextParams.push({ key, value, enabled: true }));
      setParams(nextParams);
    } catch {
      // 타이핑 중인 불완전 URL 무시
    }
  };

  const handleParamsChange = (nextParams: KeyValueRow[]) => {
    setParams(nextParams);
    try {
      const u = new URL(urlInput);
      const base = `${u.origin}${u.pathname}`;
      setUrlInput(buildUrlWithParams(base, nextParams));
    } catch {
      // 무시
    }
  };

  const curlPreview = useMemo(() => {
    const lines = [`curl -X ${method} '${urlInput}'`];
    if (followRedirects) lines.push('  -L');
    for (const h of headers) {
      if (h.enabled && h.key) {
        lines.push(`  -H '${h.key}: ${h.masked ? '••••••••' : h.value}'`);
      }
    }
    if (body.trim()) lines.push(`  -d '${body}'`);
    return lines.join(' \\\n');
  }, [method, urlInput, headers, body, followRedirects]);

  const handleSend = () => {
    void runAction(
      () =>
        client.executeTool('open_curl_viewer', {
          sessionId: data?.sessionId,
          structuredRequest: {
            method,
            url: urlInput,
            queryParams: params.filter((p) => p.key),
            headers: headers.filter((h) => h.key),
            body: body || undefined,
            followRedirects,
          },
        }),
      `${method} ${urlInput} 요청을 UI에서 재실행했습니다.`,
    );
  };

  const statusBadgeClass = (code: number) =>
    code >= 500
      ? 'ui-badge ui-badge-destructive'
      : code >= 400
        ? 'ui-badge ui-badge-warning'
        : 'ui-badge ui-badge-success';

  return (
    <div className="ui-shell">
      <header className="ui-header">
        <div>
          <h1 className="ui-title">cURL Viewer</h1>
          <p className="ui-subtitle">HTTP 요청 파싱 · 시크릿 마스킹 · 안전 실행</p>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {mode === 'standalone' && <span className="ui-badge ui-badge-warning">호스트 미연결</span>}
          {uiPayload && uiPayload.security.maskedFields.length > 0 && (
            <span className="ui-badge ui-badge-success">
              {uiPayload.security.maskedFields.length} Secrets Masked
            </span>
          )}
          {syncedMessage && <span className="ui-badge ui-badge-info">{syncedMessage}</span>}
        </div>
      </header>

      {/* Action Bar */}
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <select className="ui-select ui-mono" value={method} onChange={(e) => setMethod(e.target.value)}>
          {METHODS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <input
          className="ui-input ui-mono"
          style={{ flex: '1 1 200px', minWidth: 160 }}
          value={urlInput}
          onChange={(e) => handleUrlChange(e.target.value)}
          placeholder="https://api.example.com/v1/resource"
        />
        <button type="button" className="ui-btn ui-btn-primary" disabled={busy} onClick={handleSend}>
          {busy ? '전송 중…' : 'Send'}
        </button>
      </div>

      {error && <AlertBanner tone="danger" title="오류" items={[error]} />}
      {uiPayload && uiPayload.warnings.length > 0 && (
        <AlertBanner tone="warning" title="경고" items={uiPayload.warnings} />
      )}
      {uiPayload && uiPayload.security.originRevokedFields.length > 0 && (
        <AlertBanner
          tone="warning"
          title="Origin 변경 감지"
          items={[`보안을 위해 기존 시크릿(${uiPayload.security.originRevokedFields.join(', ')})이 폐기되었습니다.`]}
        />
      )}

      {data?.pendingPlan && (
        <ApprovalBar
          planId={data.pendingPlan.planId}
          planHash={data.pendingPlan.planHash}
          expiresAt={data.pendingPlan.expiresAt}
          reviewCard={data.pendingPlan.reviewCard}
          busy={busy}
          onApprove={(planId, planHash) =>
            void runAction(
              () => client.approvePlan(planId, planHash),
              `승인 계획(${planId})이 실행되었습니다.`,
            )
          }
          onCancel={(planId) =>
            void runAction(
              () => client.cancelPlan(planId, '사용자가 UI에서 취소했습니다.'),
              `승인 계획(${planId})을 취소했습니다.`,
            )
          }
        />
      )}

      {/* Request Card */}
      <section className="ui-card">
        <div className="ui-card-header">
          <h2 className="ui-card-title">Request</h2>
          <div className="ui-tabs">
            {(['params', 'headers', 'body', 'curl'] as const).map((t) => (
              <button
                key={t}
                type="button"
                className="ui-tab"
                data-active={reqTab === t}
                onClick={() => setReqTab(t)}
              >
                {t.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <div className="ui-card-content">
          {reqTab === 'params' && <KeyValueTable rows={params} onChange={handleParamsChange} />}
          {reqTab === 'headers' && <KeyValueTable rows={headers} onChange={setHeaders} />}
          {reqTab === 'body' && <CodeEditor value={body} onChange={setBody} />}
          {reqTab === 'curl' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <pre className="ui-code">{curlPreview}</pre>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="ui-btn ui-btn-sm"
                  onClick={() => void navigator.clipboard?.writeText(curlPreview)}
                >
                  cURL 복사 (마스킹 유지)
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Response Card */}
      {uiPayload?.response && (
        <section className="ui-card">
          <div className="ui-card-header" style={{ flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className={`${statusBadgeClass(uiPayload.response.status)} ui-mono`}>
                {uiPayload.response.status} {uiPayload.response.statusText}
              </span>
              <span className="ui-mono" style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
                {uiPayload.response.durationMs} ms · {(uiPayload.response.sizeBytes / 1024).toFixed(2)} KB
                {uiPayload.response.isTruncated ? ' (truncated)' : ''}
              </span>
            </div>
            <div className="ui-tabs">
              {(['tree', 'pretty', 'raw', 'headers'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  className="ui-tab"
                  data-active={resTab === t}
                  onClick={() => setResTab(t)}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          <div className="ui-card-content">
            {resTab === 'tree' &&
              (uiPayload.response.bodyJson !== null ? (
                <JsonTree data={uiPayload.response.bodyJson} />
              ) : (
                <CodeEditor value={uiPayload.response.bodyRaw} readOnly />
              ))}
            {resTab === 'pretty' && (
              <CodeEditor
                readOnly
                value={
                  uiPayload.response.bodyJson !== null
                    ? JSON.stringify(uiPayload.response.bodyJson, null, 2)
                    : uiPayload.response.bodyRaw
                }
              />
            )}
            {resTab === 'raw' && (
              <pre className="ui-code" style={{ maxHeight: 360, overflow: 'auto' }}>
                {uiPayload.response.bodyRaw}
              </pre>
            )}
            {resTab === 'headers' && <KeyValueTable rows={uiPayload.response.headers} readOnly />}
          </div>
        </section>
      )}
    </div>
  );
}
