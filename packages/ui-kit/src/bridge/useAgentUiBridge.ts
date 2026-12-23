import type {
  AgentUiEnvelope,
  ApprovalReviewCard,
  Provenance,
  ProvenancedValue,
} from '@agent-ui/core-runtime/protocol';
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { useEffect, useMemo, useState } from 'react';
import { resolveUiLocale, uiPick, type UiLocale } from '../i18n.js';

export type { AgentUiEnvelope, ApprovalReviewCard, Provenance, ProvenancedValue, UiLocale };

export type TransportMode = 'mcp-apps' | 'standalone';

export interface TransportClient<TSummary = unknown, TUiPayload = unknown> {
  mode: TransportMode;
  executeTool(toolName: string, args: Record<string, unknown>): Promise<AgentUiEnvelope<TSummary, TUiPayload>>;
  approvePlan(planId: string, planHash: string): Promise<AgentUiEnvelope<TSummary, TUiPayload>>;
  cancelPlan(planId: string, reason?: string): Promise<AgentUiEnvelope<TSummary, TUiPayload>>;
  submitAction(
    actionId: string,
    payload?: Record<string, unknown>,
    note?: string,
  ): Promise<AgentUiEnvelope<TSummary, TUiPayload>>;
  syncContext(text: string): Promise<void>;
  sendMessage(text: string): Promise<boolean>;
}

/**
 * MCP Apps 호스트(@modelcontextprotocol/ext-apps) 전용 브릿지 훅.
 * - connect() 전에 ontoolresult / onhostcontextchanged 핸들러 등록
 * - 호스트 테마(light/dark) 및 CSS 변수 자동 동기화
 */
export function useAgentUiBridge<TSummary = unknown, TUiPayload = unknown>(componentId: string) {
  const [mode, setMode] = useState<TransportMode>('standalone');
  const [data, setData] = useState<AgentUiEnvelope<TSummary, TUiPayload> | null>(null);
  const [mcpApp, setMcpApp] = useState<App | null>(null);
  // 호스트가 알려 주는 표시 방식. 인라인 카드는 호스트가 높이를 제한하므로 넓은 화면(fullscreen)을 지원하면 열 수 있게 한다.
  const [display, setDisplay] = useState<{ mode: string; canFullscreen: boolean; maxHeight?: number }>({ mode: 'inline', canFullscreen: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncedMessage, setSyncedMessage] = useState<string | null>(null);
  const locale = resolveUiLocale(data?.locale);

  useEffect(() => {
    let cancelled = false;

    const app = new App({ name: `agent-ui-${componentId}`, version: '0.1.0' });
    const applyThemeFromContext = (ctx?: {
      theme?: 'light' | 'dark';
      styles?: { variables?: Record<string, string | undefined> };
    }) => {
      if (!ctx) return;
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
      const c = ctx as {
        displayMode?: string;
        availableDisplayModes?: string[];
        containerDimensions?: { maxHeight?: number; height?: number };
      };
      if (c.displayMode || c.availableDisplayModes || c.containerDimensions) {
        setDisplay((prev) => ({
          mode: c.displayMode ?? prev.mode,
          canFullscreen: c.availableDisplayModes ? c.availableDisplayModes.includes('fullscreen') : prev.canFullscreen,
          // 호스트가 높이 상한을 알려 줄 때만 값이 있다. 없으면 높이 제한이 없는 것으로 본다.
          maxHeight: c.containerDimensions ? c.containerDimensions.maxHeight : prev.maxHeight,
        }));
      }
    };

    app.ontoolresult = (result) => {
      if (cancelled) return;
      const typed = result as {
        _meta?: { agentUiPayload?: AgentUiEnvelope<TSummary, TUiPayload> };
        structuredContent?: { componentId?: string; sessionId?: string };
      };
      const metaPayload = typed._meta?.agentUiPayload;
      if (metaPayload) {
        setData(metaPayload);
        return;
      }
      // _meta가 호스트에서 전달되지 않은 경우 UI 전용 get_ui_payload로 재조회 폴백
      const sc = typed.structuredContent;
      if (sc?.componentId && sc?.sessionId) {
        void app
          .callServerTool({
            name: 'get_ui_payload',
            arguments: { componentId: sc.componentId, sessionId: sc.sessionId },
          })
          .then((fallbackRes) => {
            if (cancelled || fallbackRes.isError) return;
            const fallbackPayload = (
              fallbackRes as { _meta?: { agentUiPayload?: AgentUiEnvelope<TSummary, TUiPayload> | null } }
            )._meta?.agentUiPayload;
            if (fallbackPayload) setData(fallbackPayload);
          })
          .catch(() => {
            // 폴백 실패 시 무시
          });
      }
    };
    app.onhostcontextchanged = (ctx) => {
      if (!cancelled) applyThemeFromContext(ctx);
    };

    app
      .connect()
      .then(() => {
        if (!cancelled) {
          applyThemeFromContext(app.getHostContext());
          setMcpApp(app);
          setMode('mcp-apps');
        }
      })
      .catch(() => {
        if (!cancelled) setMode('standalone');
      });

    return () => {
      cancelled = true;
    };
  }, [componentId]);

  const extractEnvelope = (raw: unknown): AgentUiEnvelope<TSummary, TUiPayload> => {
    if (raw && typeof raw === 'object') {
      const obj = raw as {
        _meta?: { agentUiPayload?: AgentUiEnvelope<TSummary, TUiPayload> };
        structuredContent?: Partial<AgentUiEnvelope<TSummary, TUiPayload>>;
        agentUiPayload?: AgentUiEnvelope<TSummary, TUiPayload>;
        componentId?: string;
      };
      if (obj._meta?.agentUiPayload) return obj._meta.agentUiPayload;
      if (obj.agentUiPayload) return obj.agentUiPayload;
      if (obj.structuredContent?.componentId) {
        return {
          componentId: obj.structuredContent.componentId,
          sessionId: obj.structuredContent.sessionId ?? data?.sessionId ?? '',
          status: obj.structuredContent.status,
          summary: obj.structuredContent.summary,
          uiPayload: obj.structuredContent.uiPayload,
          pendingPlan: obj.structuredContent.pendingPlan,
          lastAction: obj.structuredContent.lastAction,
        };
      }
      if (obj.componentId) return obj as AgentUiEnvelope<TSummary, TUiPayload>;
    }
    return { componentId, sessionId: data?.sessionId ?? '', status: 'completed' };
  };

  const client = useMemo<TransportClient<TSummary, TUiPayload>>(() => {
    return {
      mode,
      async executeTool(toolName, args) {
        if (mode === 'mcp-apps' && mcpApp) {
          const res = await mcpApp.callServerTool({ name: toolName, arguments: args });
          if (res.isError) {
            throw new Error(
              res.content?.map((c) => ('text' in c ? c.text : '')).join('\n') || 'Tool error',
            );
          }
          return extractEnvelope(res);
        }
        throw new Error(uiPick(locale, 'No connected runtime host.', '연결된 런타임 호스트가 없습니다.'));
      },
      async approvePlan(planId, planHash) {
        if (mode === 'mcp-apps' && mcpApp) {
          const res = await mcpApp.callServerTool({
            name: 'approve_action_plan',
            arguments: { planId, planHash },
          });
          if (res.isError) {
            throw new Error(
              res.content?.map((c) => ('text' in c ? c.text : '')).join('\n') || 'Approval rejected',
            );
          }
          return extractEnvelope(res);
        }
        throw new Error(uiPick(locale, 'No connected runtime host.', '연결된 런타임 호스트가 없습니다.'));
      },
      async cancelPlan(planId, reason) {
        if (mode === 'mcp-apps' && mcpApp) {
          const res = await mcpApp.callServerTool({
            name: 'cancel_action_plan',
            arguments: { planId, reason },
          });
          if (res.isError) {
            throw new Error(
              res.content?.map((c) => ('text' in c ? c.text : '')).join('\n') || 'Cancel failed',
            );
          }
          return extractEnvelope(res);
        }
        throw new Error(uiPick(locale, 'No connected runtime host.', '연결된 런타임 호스트가 없습니다.'));
      },
      async submitAction(actionId, payload, note) {
        if (mode === 'mcp-apps' && mcpApp) {
          const res = await mcpApp.callServerTool({
            name: 'submit_ui_action',
            arguments: {
              // universal-view처럼 여러 컴포넌트가 공유하는 UI는 실제 컴포넌트 id로 액션을 보낸다
              componentId: data?.componentId || componentId,
              sessionId: data?.sessionId || `sess_${Date.now()}`,
              actionId,
              payload,
              note,
            },
          });
          if (res.isError) {
            throw new Error(
              res.content?.map((c) => ('text' in c ? c.text : '')).join('\n') || 'Action failed',
            );
          }
          return extractEnvelope(res);
        }
        throw new Error(uiPick(locale, 'No connected runtime host.', '연결된 런타임 호스트가 없습니다.'));
      },
      async syncContext(text) {
        if (mode === 'mcp-apps' && mcpApp) {
          const hostCaps = mcpApp.getHostCapabilities();
          if (hostCaps?.updateModelContext) {
            await mcpApp.updateModelContext({
              content: [{ type: 'text', text }],
            });
            setSyncedMessage(uiPick(locale, 'Model context synced', '모델 컨텍스트 동기화됨'));
          }
        }
      },
      async sendMessage(text) {
        // ui/message를 받은 호스트는 바로 보내거나(Antigravity), 허용을 묻거나, 입력창에 넣어 사용자에게 맡긴다(Claude Desktop).
        // 앱은 어느 쪽인지 알 수 없으므로(오류 없는 응답도 모델이 읽었다는 뜻이 아님) 모든 호스트에서 사실인 문구 하나만 쓴다.
        // 허용을 묻는 동안 카드를 붙잡지 않도록 기다리지 않는다.
        if (mode === 'mcp-apps' && mcpApp) {
          const hostCaps = mcpApp.getHostCapabilities();
          if (hostCaps?.message) {
            mcpApp
              .sendMessage({ role: 'user', content: [{ type: 'text', text }] })
              .then((res) =>
                setSyncedMessage(
                  res.isError
                    ? uiPick(locale, 'Could not send result to chat', '결과를 대화에 넘기지 못함')
                    : uiPick(locale, 'Sent result to chat', '결과를 대화에 넘김'),
                ),
              )
              .catch(() =>
                setSyncedMessage(uiPick(locale, 'Could not send result to chat', '결과를 대화에 넘기지 못함')),
              );
            return true;
          }
        }
        return false;
      },
    };
  }, [mode, mcpApp, componentId, data?.sessionId, locale]);

  const runAction = async (fn: () => Promise<AgentUiEnvelope<TSummary, TUiPayload>>, syncNote?: string) => {
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      setData(next);
      if (syncNote) await client.syncContext(syncNote);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const submitAction = async (actionId: string, payload?: Record<string, unknown>, note?: string) => {
    const syncText = `[UI Action: ${componentId}/${actionId}]${note ? ` ${note}` : ''}${
      payload ? ` ${JSON.stringify(payload)}` : ''
    }`;
    await runAction(() => client.submitAction(actionId, payload, note), syncText);
  };

  // 클릭 핸들러 안에서 불러야 한다 (호스트는 사용자 입력 없이 온 요청을 거절할 수 있음)
  const toggleFullscreen = async () => {
    if (mode !== 'mcp-apps' || !mcpApp) return;
    try {
      const res = await mcpApp.requestDisplayMode({ mode: display.mode === 'fullscreen' ? 'inline' : 'fullscreen' });
      setDisplay((prev) => ({ ...prev, mode: res.mode }));
    } catch {
      // 지원하지 않거나 거절하면 지금 표시 방식을 유지한다
    }
  };

  return {
    mode,
    display,
    toggleFullscreen,
    data,
    busy,
    error,
    syncedMessage,
    locale,
    client,
    runAction,
    submitAction,
    setData,
  };
}
