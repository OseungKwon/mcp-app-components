import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  registerAppResource,
  registerAppTool as registerAppToolBase,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { McpServer, type RegisteredResource, type RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ActionPlanStore } from './action-plan-store.js';
import { tryResolveApprovalInTerminal } from './adapters/approval-channel.js';
import { adaptToolOutput } from './adapters/output-adapter.js';
import { tryRequestTerminalOverlay } from './adapters/overlay-ipc-client.js';
import {
  renderTerminalCard,
  renderUiDocumentCard,
} from './adapters/terminal-card.js';
import {
  inspectComponentCatalog,
  mutateComponentCatalog,
} from './component-catalog.js';
import { detectEnabledOverride, loadComponentsFromDisk, resolveEnabledComponents } from './component-loader.js';
import { COMPONENT_STUDIO_ID, createComponentStudio } from './component-studio.js';
import { COMPONENT_SWITCH_ID, createComponentSwitch } from './component-switch.js';
import { getLocale } from './i18n.js';
import { SecretVault } from './security/secret-vault.js';
import { SessionStore } from './session-store.js';
import type { AnyComponentDefinition, FormatTextContext, HostCapabilities } from './types.js';
import { parseUiDocument, UiDocumentInputSchema } from './ui-document.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UNIVERSAL_UI_ENTRY_PATH = path.resolve(
  __dirname,
  '..',
  '..',
  'components',
  'universal-view',
  'dist',
  'index.html',
);
const MANAGER_UI_ENTRY_PATH = path.resolve(
  __dirname,
  '..',
  '..',
  'components',
  'component-manager',
  'dist',
  'index.html',
);

async function readUiBundleOrFallback(filePath: string, title: string): Promise<string> {
  try {
    return await fs.readFile(filePath, 'utf-8');
  } catch {
    return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><p>UI 번들을 찾을 수 없습니다: ${filePath}. <code>npm run build:ui</code>를 먼저 실행하세요.</p></body></html>`;
  }
}

const UI_EXTENSION_ID = 'io.modelcontextprotocol/ui';

const READ_ONLY_TOOL_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function containsCommandSubstitution(value: string): boolean {
  return /\$\(|`/.test(value);
}

/** 중첩 객체 · 배열 안의 모든 문자열에 fn을 적용한 사본을 만든다 (승인 카드 details 마스킹용). */
function mapStringsDeep<T>(value: T, fn: (text: string) => string): T {
  if (typeof value === 'string') return fn(value) as T;
  if (Array.isArray(value)) return value.map((v) => mapStringsDeep(v, fn)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, mapStringsDeep(v, fn)]),
    ) as T;
  }
  return value;
}

export function detectHostCapabilities(server: McpServer): HostCapabilities {
  const clientCaps = server.server.getClientCapabilities() as
    | {
        elicitation?: unknown;
        extensions?: Record<string, { mimeTypes?: string[] }>;
      }
    | undefined;

  const uiExt = clientCaps?.extensions?.[UI_EXTENSION_ID];
  const uiMimeTypes = Array.isArray(uiExt?.mimeTypes) ? uiExt.mimeTypes : [];
  const supportsUi = Boolean(uiExt) && (uiMimeTypes.length === 0 || uiMimeTypes.includes(RESOURCE_MIME_TYPE));
  const elicitationCap = clientCaps?.elicitation;
  const supportsElicitation = Boolean(
    elicitationCap &&
      typeof elicitationCap === 'object' &&
      ('form' in elicitationCap
        ? Boolean((elicitationCap as { form?: unknown }).form)
        : Object.keys(elicitationCap).length === 0),
  );

  return { supportsUi, uiMimeTypes, supportsElicitation };
}

export interface ComponentSyncResult {
  added: string[];
  updated: string[];
  removed: string[];
}

export interface RuntimeServerInstance {
  server: McpServer;
  planStore: ActionPlanStore;
  sessionStore: SessionStore;
  vault: SecretVault;
  syncComponents: (nextComponents: AnyComponentDefinition[]) => ComponentSyncResult;
}

export function createAgentUiRuntimeServer(components: AnyComponentDefinition[]): RuntimeServerInstance {
  const componentInstructions = components.map(
    (c) => `- ${c.toolName ?? c.id.replace(/-/g, '_')}: ${c.description}`,
  );
  const server = new McpServer(
    {
      name: 'mcp-app-components',
      version: '0.1.0',
    },
    {
      instructions: [
        'mcp-app-components MCP server provides interactive UI tools:',
        '- view: Render charts, tables, cards, code, diffs, and forms in the side panel or terminal.',
        '- settings: Browse, preview, enable/disable, edit, or delete UI components.',
        '- save_component: Create or edit a custom card/viewer/approval card in the conversation (the user approves the source). Use this instead of telling the user to run npm commands.',
        '- run_component: Run any enabled component by id when its own tool is not in your tool list yet.',
        '- change_component: Enable, disable, or delete a component when the user asks in the conversation (the user approves; deletes are backed up).',
        ...componentInstructions,
        '- ui_state: Fetch the latest masked UI session snapshot.',
        'In terminal hosts a result may carry `terminalCard`: the card formatted as Markdown. The user cannot see tool results, so show it in your reply verbatim as Markdown (do not wrap the whole card in a single code block).',
      ].join('\n'),
    },
  );

  /**
   * 화면 없는 호스트에서는 글(content)로 그린 카드를 structuredContent.terminalCard에도 넣는다.
   * structuredContent가 있으면 글을 모델에게 넘기지 않는 호스트(Claude Code)가 있어, 그대로 두면 카드가 아무 데도 보이지 않는다.
   */
  const withTerminalCard = <T>(result: T): T => {
    const r = result as { content?: Array<{ type: string; text?: string }>; structuredContent?: Record<string, unknown> } | undefined;
    if (!r?.structuredContent || r.structuredContent.terminalCard !== undefined) return result;
    if (detectHostCapabilities(server).supportsUi) return result;
    const text = (r.content ?? []).filter((c) => c.type === 'text' && c.text).map((c) => c.text).join('\n\n');
    if (text) r.structuredContent.terminalCard = text;
    return result;
  };
  const registerAppTool = ((srv: McpServer, name: string, config: unknown, handler: (...args: unknown[]) => unknown) =>
    registerAppToolBase(srv, name, config as never, (async (...args: unknown[]) => withTerminalCard(await handler(...args))) as never)) as unknown as typeof registerAppToolBase;

  const planStore = new ActionPlanStore();
  const sessionStore = new SessionStore();
  const vault = new SecretVault();
  const componentMap = new Map<string, AnyComponentDefinition>();
  const registeredHandles = new Map<string, { tool: RegisteredTool; resource: RegisteredResource }>();

  // 전용 UI 번들이 없는 컴포넌트는 universal-view가 그리므로, toUiDocument 결과를 uiPayload.document에 실어 보낸다
  const attachUniversalDocument = (
    component: AnyComponentDefinition,
    ctx: FormatTextContext<unknown, unknown>,
    payload: unknown,
  ): unknown => {
    if (component.uiEntryPath || !component.toUiDocument) return payload;
    const document = component.toUiDocument(ctx);
    if (!document) return payload;
    const base =
      payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};
    return { ...base, document };
  };

  const runComponentTool = async (
    component: AnyComponentDefinition,
    rawArgs: Record<string, unknown>,
  ): Promise<{
    content: Array<{ type: 'text'; text: string }>;
    structuredContent?: Record<string, unknown>;
    _meta?: Record<string, unknown>;
  }> => {
    const capabilities = detectHostCapabilities(server);
    const sessionId =
      typeof rawArgs.sessionId === 'string' && rawArgs.sessionId.length > 0
        ? rawArgs.sessionId
        : `sess_${crypto.randomBytes(8).toString('hex')}`;

    const resourceUri = `ui://${component.id}/view.html`;

    const parsedInput = component.inputSchema.parse(rawArgs);

    // Antigravity aux_pane / global 진입점은 도구를 빈 인자({})로 호출하므로 기본 화면 반환
    const isDefaultEmpty = component.isEmptyInput
      ? component.isEmptyInput(parsedInput)
      : !Object.keys(rawArgs).some(
          (k) => k !== 'sessionId' && rawArgs[k] !== undefined,
        );
    if (isDefaultEmpty && component.emptyLaunchHint) {
      return {
        content: [{ type: 'text' as const, text: component.emptyLaunchHint }],
        structuredContent: {
          componentId: component.id,
          sessionId,
          status: 'empty',
        },
        _meta: {
          ui: { resourceUri },
          agentUiPayload: {
            componentId: component.id,
            sessionId,
            locale: getLocale(),
            status: 'empty',
          },
        },
      };
    }

    const vaultHandle = vault.forSession(sessionId);
    const ctx = {
      sessionId,
      vault: vaultHandle,
      hostSupportsUi: capabilities.supportsUi,
      hostSupportsElicitation: capabilities.supportsElicitation,
    };

    const prepared = component.prepare
      ? await component.prepare(parsedInput, ctx)
      : { normalized: parsedInput, requiresApproval: false };

    // 컴포넌트별 시크릿 추출 훅 실행
    // 명령 치환이 든 값을 vault에 넣으면 승인 화면의 commandPreview에서 실행될 코드가 가려진다.
    // 어떤 커스텀 컴포넌트든 승인자가 실행 내용을 볼 수 있도록 core에서 한 번 더 걸러 낸다.
    let skippedExecutableSecrets = 0;
    if (component.extractSecrets) {
      for (const secret of component.extractSecrets(prepared.normalized)) {
        if (containsCommandSubstitution(secret.value)) {
          skippedExecutableSecrets += 1;
          continue;
        }
        vaultHandle.store(secret);
      }
    }

    if (prepared.requiresApproval) {
      if (!prepared.reviewCard) {
        throw new Error(`컴포넌트(${component.id})가 승인을 요구했지만 reviewCard를 반환하지 않았습니다.`);
      }
      const maskedCard = {
        ...prepared.reviewCard,
        commandPreview: vaultHandle.maskText(prepared.reviewCard.commandPreview),
        ...(prepared.reviewCard.details
          ? { details: mapStringsDeep(prepared.reviewCard.details, (t) => vaultHandle.maskText(t)) }
          : {}),
        // 요약은 승인 화면 맨 앞에 오므로 에이전트가 제목 · 설명에 옮겨 적은 시크릿도 가린다 (status 값은 그대로)
        ...(prepared.reviewCard.summary
          ? {
              summary: {
                ...prepared.reviewCard.summary,
                ...(prepared.reviewCard.summary.headline !== undefined
                  ? { headline: vaultHandle.maskText(prepared.reviewCard.summary.headline) }
                  : {}),
                ...(prepared.reviewCard.summary.explanation !== undefined
                  ? { explanation: vaultHandle.maskText(prepared.reviewCard.summary.explanation) }
                  : {}),
                check: {
                  ...prepared.reviewCard.summary.check,
                  text: vaultHandle.maskText(prepared.reviewCard.summary.check.text),
                },
              },
            }
          : {}),
        ...(skippedExecutableSecrets > 0
          ? {
              risk: {
                level: 'critical' as const,
                reasons: [
                  ...prepared.reviewCard.risk.reasons,
                  '시크릿으로 추출된 값 안에 명령 치환($( ) 또는 백틱)이 있어 마스킹하지 않았습니다. 원문을 직접 확인하세요.',
                ],
              },
            }
          : {}),
      };
      const plan = planStore.create({
        componentId: component.id,
        sessionId,
        normalized: prepared.normalized,
        reviewCard: maskedCard,
      });

      sessionStore.save({
        componentId: component.id,
        sessionId,
        status: 'pending_approval',
        summary: { riskLevel: maskedCard.risk.level, planId: plan.planId },
        pendingPlanId: plan.planId,
      });

      const pendingPlan = {
        planId: plan.planId,
        planHash: plan.planHash,
        expiresAt: new Date(plan.expiresAt).toISOString(),
        reviewCard: maskedCard,
      };

      const resolution = await tryResolveApprovalInTerminal({
        server,
        capabilities,
        componentId: component.id,
        title: component.title,
        sessionId,
        pendingPlan,
      });

      if (resolution.outcome === 'approve') {
        return await executeApprovedPlan(resolution.planId, resolution.planHash);
      }
      if (resolution.outcome === 'cancel') {
        return cancelActionPlan(resolution.planId, resolution.reason);
      }

      return adaptToolOutput({
        component,
        sessionId,
        capabilities,
        resourceUri,
        pendingPlan,
        uiPayload: attachUniversalDocument(component, { sessionId, pendingPlan }, undefined),
      });
    }

    const result = component.execute
      ? await component.execute(prepared.normalized, ctx)
      : {
          summary: {
            title: component.title,
            mode: 'presenter',
          },
          uiPayload: prepared.normalized,
        };
    const redactedPayload = attachUniversalDocument(
      component,
      { sessionId, summary: result.summary, uiPayload: result.uiPayload },
      component.redactOutput ? component.redactOutput(result.uiPayload, vaultHandle) : result.uiPayload,
    );

    sessionStore.save({
      componentId: component.id,
      sessionId,
      status: 'completed',
      summary: result.summary,
      uiPayload: redactedPayload,
    });

    if (!capabilities.supportsUi) {
      // toUiDocument 훅이 있으면 tui-overlay 수정 없이도 커스텀 컴포넌트를 24-bit 오버레이로 자동 렌더링
      const overlayDoc = component.toUiDocument?.({
        sessionId,
        summary: result.summary,
        uiPayload: redactedPayload,
      });
      const baseOverlayPayload =
        redactedPayload && typeof redactedPayload === 'object'
          ? (redactedPayload as Record<string, unknown>)
          : undefined;
      const overlayPayload = overlayDoc
        ? { ...(baseOverlayPayload ?? {}), document: overlayDoc }
        : baseOverlayPayload;

      await tryRequestTerminalOverlay({
        type: 'open_overlay',
        session: {
          componentId: component.id,
          title: component.title,
          sessionId,
          status: 'completed',
          summary: (result.summary ?? undefined) as Record<string, unknown> | undefined,
          uiPayload: overlayPayload,
        },
      });
    }

    return adaptToolOutput({
      component,
      sessionId,
      capabilities,
      resourceUri,
      summary: result.summary,
      uiPayload: redactedPayload,
    });
  };

  const executeApprovedPlan = async (planId: string, planHash: string) => {
    const plan = planStore.consumeForExecution(planId, planHash);
    const component = componentMap.get(plan.componentId);
    if (!component) {
      throw new Error(`알 수 없는 컴포넌트입니다: ${plan.componentId}`);
    }
    const capabilities = detectHostCapabilities(server);
    const vaultHandle = vault.forSession(plan.sessionId);
    const ctx = {
      sessionId: plan.sessionId,
      vault: vaultHandle,
      hostSupportsUi: capabilities.supportsUi,
      hostSupportsElicitation: capabilities.supportsElicitation,
    };

    const result = component.execute
      ? await component.execute(plan.normalized, ctx)
      : {
          summary: {
            title: component.title,
            mode: 'presenter',
          },
          uiPayload: plan.normalized,
        };
    const redactedPayload = attachUniversalDocument(
      component,
      { sessionId: plan.sessionId, summary: result.summary, uiPayload: result.uiPayload },
      component.redactOutput ? component.redactOutput(result.uiPayload, vaultHandle) : result.uiPayload,
    );

    sessionStore.save({
      componentId: component.id,
      sessionId: plan.sessionId,
      status: 'completed',
      summary: result.summary,
      uiPayload: redactedPayload,
    });

    return adaptToolOutput({
      component,
      sessionId: plan.sessionId,
      capabilities,
      resourceUri: `ui://${component.id}/view.html`,
      summary: result.summary,
      uiPayload: redactedPayload,
    });
  };

  const cancelActionPlan = (planId: string, reason?: string) => {
    const plan = planStore.cancel(planId, reason);
    const finalReason = reason ?? '사용자가 취소했습니다.';
    sessionStore.save({
      componentId: plan.componentId,
      sessionId: plan.sessionId,
      status: 'cancelled',
      summary: { planId: plan.planId, cancelled: true, reason: finalReason },
    });
    const capabilities = detectHostCapabilities(server);
    const text = capabilities.supportsUi
      ? `승인 계획(${plan.planId})이 취소되었습니다.${reason ? ` 사유: ${reason}` : ''}`
      : renderTerminalCard({
          header: `[CANCELLED] ${plan.componentId} · 실행 취소됨`,
          meta: [
            { label: '계획 ID', value: plan.planId },
            { label: '세션 ID', value: plan.sessionId },
          ],
          sections: [
            {
              title: '취소 사유',
              lines: [`• ${finalReason}`],
            },
          ],
        });
    const cancelSummary = { planId: plan.planId, cancelled: true, reason: finalReason };
    return {
      content: [
        {
          type: 'text' as const,
          text,
        },
      ],
      structuredContent: {
        componentId: plan.componentId,
        sessionId: plan.sessionId,
        planId: plan.planId,
        status: 'cancelled',
        reason: finalReason,
      },
      _meta: {
        agentUiPayload: {
          componentId: plan.componentId,
          sessionId: plan.sessionId,
          locale: getLocale(),
          status: 'cancelled',
          summary: cancelSummary,
        },
      },
    };
  };

  // 1) 컴포넌트별 Tool + ui:// Resource 등록 (런타임 핫-리로드 지원)
  const registerComponent = (component: AnyComponentDefinition) => {
    const resourceUri = `ui://${component.id}/view.html`;
    const toolName = component.toolName ?? component.id.replace(/-/g, '_');

    const existing = registeredHandles.get(component.id);
    if (existing) {
      existing.tool.remove();
      existing.resource.remove();
      registeredHandles.delete(component.id);
    }

    componentMap.set(component.id, component);

    // MCP Apps Resource 등록
    const resource = registerAppResource(
      server,
      resourceUri,
      resourceUri,
      { mimeType: RESOURCE_MIME_TYPE },
      async () => {
        const current = componentMap.get(component.id) ?? component;
        const html = await readUiBundleOrFallback(current.uiEntryPath ?? UNIVERSAL_UI_ENTRY_PATH, current.title);
        return {
          contents: [
            {
              uri: resourceUri,
              mimeType: RESOURCE_MIME_TYPE,
              text: html,
              _meta: current.csp
                ? {
                    ui: {
                      csp: {
                        connectDomains: current.csp.connectDomains ?? [],
                        resourceDomains: current.csp.resourceDomains ?? [],
                      },
                    },
                  }
                : undefined,
            },
          ],
        };
      },
    );

    // 주의: confirmed 같은 승인 플래그는 절대 LLM 스키마에 노출하지 않는다.
    const toolShape =
      component.inputSchema instanceof z.ZodObject
        ? { ...component.inputSchema.shape }
        : { payload: component.inputSchema.optional() };

    const toolMeta: Record<string, unknown> = {
      ...(component.hostMeta ?? {}),
      ui: {
        resourceUri,
        visibility: ['model', 'app'],
      },
    };
    if (component.entrypoints && component.entrypoints.length > 0 && !('com.google.antigravity/ui' in toolMeta)) {
      toolMeta['com.google.antigravity/ui'] = {
        entrypoints: component.entrypoints,
      };
    }

    const isReadOnlyPresenter = !component.prepare && !component.execute;
    const tool = registerAppTool(
      server,
      toolName,
      {
        title: component.title,
        description: component.description,
        inputSchema: toolShape,
        ...(isReadOnlyPresenter ? { annotations: READ_ONLY_TOOL_ANNOTATIONS } : {}),
        _meta: toolMeta,
      },
      async (args: Record<string, unknown>) => {
        const current = componentMap.get(component.id) ?? component;
        const innerArgs =
          current.inputSchema instanceof z.ZodObject
            ? args
            : ((args.payload ?? {}) as Record<string, unknown>);
        return await runComponentTool(current, innerArgs);
      },
    );

    registeredHandles.set(component.id, { tool, resource });
  };

  for (const component of components) {
    registerComponent(component);
  }

  // 디스크 기준으로 컴포넌트를 다시 불러와 도구 목록에 반영 (핫 리로드 · Settings · save_component가 같은 규칙을 쓴다)
  const reloadFromDisk = async () => {
    const nextComponents = await loadComponentsFromDisk({
      cacheBust: true,
      enabledIds: await resolveEnabledComponents(),
    });
    syncComponents(nextComponents);
  };

  // 대화 안에서 컴포넌트를 만드는 내장 컴포넌트. 디스크 목록과 무관하게 항상 등록된다.
  const coreComponentIds = new Set<string>();
  if (process.env.MCP_APP_COMPONENTS_DISABLE_STUDIO !== '1') {
    registerComponent(createComponentStudio({ reload: reloadFromDisk }));
    coreComponentIds.add(COMPONENT_STUDIO_ID);
    registerComponent(createComponentSwitch({ reload: reloadFromDisk }));
    coreComponentIds.add(COMPONENT_SWITCH_ID);
  }

  const syncComponents = (nextComponents: AnyComponentDefinition[]): ComponentSyncResult => {
    const added: string[] = [];
    const updated: string[] = [];
    const removed: string[] = [];
    const nextIds = new Set(nextComponents.map((c) => c.id));

    for (const [id, handle] of Array.from(registeredHandles.entries())) {
      if (!nextIds.has(id) && !coreComponentIds.has(id)) {
        handle.tool.remove();
        handle.resource.remove();
        registeredHandles.delete(id);
        componentMap.delete(id);
        removed.push(id);
      }
    }

    for (const comp of nextComponents) {
      if (coreComponentIds.has(comp.id)) continue;
      const existed = registeredHandles.has(comp.id);
      registerComponent(comp);
      if (existed) updated.push(comp.id);
      else added.push(comp.id);
    }

    if ((added.length > 0 || updated.length > 0 || removed.length > 0) && server.isConnected()) {
      server.sendToolListChanged();
      server.sendResourceListChanged();
    }

    return { added, updated, removed };
  };

  // visibility ["app"]은 MCP Apps를 지원하는 호스트만 해석한다.
  // UI 확장이 없는 호스트는 이 필드를 무시하고 도구를 모델에 그대로 노출하므로,
  // 상태를 바꾸는 UI 전용 도구는 서버에서도 호출 주체를 한 번 더 확인한다.
  // (터미널 오버레이 · Elicitation 승인은 이 도구를 거치지 않고 executeApprovedPlan을 직접 호출한다)
  const assertCalledFromAppHost = (toolName: string) => {
    if (!detectHostCapabilities(server).supportsUi) {
      throw new Error(
        `${toolName}은(는) MCP Apps UI에서만 호출할 수 있습니다. 이 호스트는 UI 확장을 지원하지 않아 모델의 직접 호출을 차단했습니다. 터미널에서는 TUI 오버레이 또는 Elicitation 승인 프롬프트를 사용하세요.`,
      );
    }
  };

  // 2) 공통 승인 도구 (UI 전용: visibility ["app"] — LLM 직접 승인 원천 차단)
  registerAppTool(
    server,
    'approve_action_plan',
    {
      title: 'Approve Action Plan (UI Only)',
      description: '사용자가 UI에서 명시적으로 승인한 불변 ActionPlan을 정확히 1회 실행합니다.',
      inputSchema: {
        planId: z.string().min(1),
        planHash: z.string().min(1),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async ({ planId, planHash }) => {
      assertCalledFromAppHost('approve_action_plan');
      return await executeApprovedPlan(planId, planHash);
    },
  );

  // 3) 공통 취소 도구 (UI 전용)
  registerAppTool(
    server,
    'cancel_action_plan',
    {
      title: 'Cancel Action Plan (UI Only)',
      description: '사용자가 UI에서 승인 대기 중인 ActionPlan을 취소합니다.',
      inputSchema: {
        planId: z.string().min(1),
        reason: z.string().optional(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async ({ planId, reason }) => cancelActionPlan(planId, reason),
  );

  // 4) UI 전용 페이로드 재조회 도구 (_meta 격리가 안 되는 호스트 대비)
  registerAppTool(
    server,
    'get_ui_payload',
    {
      title: 'Get UI Payload (UI Only)',
      description: 'UI 렌더링용 상세 페이로드(마스킹 적용)를 조회합니다.',
      inputSchema: {
        componentId: z.string().min(1),
        sessionId: z.string().min(1),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async ({ componentId, sessionId }) => {
      const snap = sessionStore.get(componentId, sessionId);
      return {
        content: [{ type: 'text' as const, text: snap ? 'UI payload loaded.' : 'Session not found.' }],
        _meta: {
          agentUiPayload: snap
            ? {
                componentId: snap.componentId,
                sessionId: snap.sessionId,
                locale: getLocale(),
                status: snap.status,
                summary: snap.summary,
                uiPayload: snap.uiPayload,
              }
            : null,
        },
      };
    },
  );

  // 4-2) UI 전용 범용 액션 제출 도구 (Action-Out: 사용자 선택/입력 결과를 세션과 모델로 역전달)
  registerAppTool(
    server,
    'submit_ui_action',
    {
      title: 'Submit UI Action (UI Only)',
      description: 'UI에서 사용자가 선택한 항목·폼 입력·버튼 액션을 세션에 기록하고 필요 시 컴포넌트 액션 훅을 실행합니다.',
      inputSchema: {
        componentId: z.string().min(1),
        sessionId: z.string().min(1),
        actionId: z.string().min(1),
        payload: z.record(z.string(), z.unknown()).optional(),
        note: z.string().optional(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async ({ componentId, sessionId, actionId, payload, note }) => {
      const component = componentMap.get(componentId);
      const capabilities = detectHostCapabilities(server);
      const vaultHandle = vault.forSession(sessionId);
      const prev = sessionStore.get(componentId, sessionId);
      const recordedAction = {
        actionId,
        payload,
        note,
        submittedAt: new Date().toISOString(),
      };

      let nextSummary: unknown = prev?.summary ?? { componentId, actionId };
      let nextUiPayload = prev?.uiPayload;

      if (component?.onUiAction) {
        const res = await component.onUiAction(
          { actionId, payload, note },
          {
            sessionId,
            vault: vaultHandle,
            hostSupportsUi: capabilities.supportsUi,
            hostSupportsElicitation: capabilities.supportsElicitation,
          },
        );
        nextSummary = res.summary;
        nextUiPayload = attachUniversalDocument(
          component,
          { sessionId, summary: res.summary, uiPayload: res.uiPayload },
          component.redactOutput ? component.redactOutput(res.uiPayload, vaultHandle) : res.uiPayload,
        );
      }

      sessionStore.save({
        componentId,
        sessionId,
        status: 'completed',
        summary: nextSummary,
        uiPayload: nextUiPayload,
        lastAction: recordedAction,
      });

      const resourceUri = `ui://${componentId}/view.html`;
      return {
        content: [
          {
            type: 'text' as const,
            text: `[UI Action] ${componentId}/${actionId}${note ? ` — ${note}` : ''}`,
          },
        ],
        structuredContent: {
          componentId,
          sessionId,
          status: 'completed',
          summary: nextSummary,
          lastAction: recordedAction,
        },
        _meta: {
          ui: { resourceUri },
          agentUiPayload: {
            componentId,
            sessionId,
            locale: getLocale(),
            status: 'completed',
            summary: nextSummary,
            uiPayload: nextUiPayload,
            lastAction: recordedAction,
          },
        },
      };
    },
  );

  // 5) 범용 선언형 UI 렌더링 도구 (스킬·에이전트가 빌드 없이 차트/테이블/KV/로그/Diff/콜아웃을 즉시 시각화)
  const universalResourceUri = 'ui://universal/view.html';
  registerAppResource(
    server,
    universalResourceUri,
    universalResourceUri,
    { mimeType: RESOURCE_MIME_TYPE },
    async () => {
      const html = await readUiBundleOrFallback(UNIVERSAL_UI_ENTRY_PATH, 'Universal Agent UI');
      return {
        contents: [
          {
            uri: universalResourceUri,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
          },
        ],
      };
    },
  );

  registerAppTool(
    server,
    'view',
    {
      title: 'View',
      description:
        '차트·표·요약 카드·코드·Diff·버튼·폼 블록을 조합해 사이드 패널 또는 터미널에 즉석 UI를 렌더링합니다.',
      inputSchema: UiDocumentInputSchema.shape,
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
      _meta: {
        ui: {
          resourceUri: universalResourceUri,
          visibility: ['model', 'app'],
        },
      },
    },
    async (rawArgs: Record<string, unknown>) => {
      const doc = parseUiDocument(rawArgs);
      const capabilities = detectHostCapabilities(server);
      const sessionId =
        doc.sessionId && doc.sessionId.length > 0
          ? doc.sessionId
          : `sess_${crypto.randomBytes(8).toString('hex')}`;

      const summary = {
        title: doc.title,
        subtitle: doc.subtitle,
        status: doc.status ?? 'info',
        blockCount: doc.blocks.length,
        blockTypes: doc.blocks.map((b) => b.type),
      };
      const uiPayload = { document: doc };

      sessionStore.save({
        componentId: 'universal',
        sessionId,
        status: 'completed',
        summary,
        uiPayload,
      });

      if (!capabilities.supportsUi) {
        await tryRequestTerminalOverlay({
          type: 'open_overlay',
          session: {
            componentId: 'universal',
            title: doc.title,
            sessionId,
            status: 'completed',
            summary,
            uiPayload,
          },
        });
      }

      const text = capabilities.supportsUi
        ? `[${(doc.status ?? 'info').toUpperCase()}] ${doc.title}${doc.subtitle ? ` (${doc.subtitle})` : ''} · ${doc.blocks.length}개 블록 렌더링 완료`
        : renderUiDocumentCard(doc, sessionId);

      return {
        content: [{ type: 'text' as const, text }],
        structuredContent: {
          componentId: 'universal',
          sessionId,
          status: 'completed',
          summary,
        },
        _meta: {
          ui: { resourceUri: universalResourceUri },
          agentUiPayload: {
            componentId: 'universal',
            sessionId,
            locale: getLocale(),
            status: 'completed',
            summary,
            uiPayload,
          },
        },
      };
    },
  );

  // 6) 내장 컴포넌트 매니저 도구 (목록 조회 · 프리뷰 · 활성/비활성 · 수정 요청 · 삭제)
  const managerResourceUri = 'ui://component-manager/view.html';
  registerAppResource(
    server,
    managerResourceUri,
    managerResourceUri,
    { mimeType: RESOURCE_MIME_TYPE },
    async () => {
      const html = await readUiBundleOrFallback(MANAGER_UI_ENTRY_PATH, 'Component Manager');
      return {
        contents: [
          {
            uri: managerResourceUri,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
          },
        ],
      };
    },
  );

  const buildManagerResponse = async (
    sessionId: string,
    selectedId?: string,
    notice?: string,
  ) => {
    const capabilities = detectHostCapabilities(server);
    const catalog = await inspectComponentCatalog();
    const uiPayload = {
      catalog,
      selectedId: selectedId ?? catalog.items[0]?.id,
      notice,
    };
    const summary = {
      enabledCount: catalog.enabledCount,
      totalCount: catalog.totalCount,
      ...(notice ? { notice } : {}),
    };

    sessionStore.save({
      componentId: 'component-manager',
      sessionId,
      status: 'completed',
      summary,
      uiPayload,
    });

    const text = capabilities.supportsUi
      ? notice ?? `Component Manager (${catalog.enabledCount}/${catalog.totalCount} enabled)`
      : renderUiDocumentCard(
          {
            title: 'Settings',
            subtitle: `${catalog.enabledCount}/${catalog.totalCount} enabled`,
            status: 'info',
            blocks: [
              {
                type: 'table',
                title: 'MCP App Components',
                columns: ['ID', 'State', 'Mode', 'Title'],
                rows: catalog.items.map((item) => [
                  item.id,
                  item.enabled ? 'enabled' : 'available',
                  item.mode,
                  item.title,
                ]),
              },
            ],
          },
          sessionId,
        );

    return {
      content: [{ type: 'text' as const, text }],
      structuredContent: {
        componentId: 'component-manager',
        sessionId,
        status: 'completed',
        summary,
        uiPayload,
      },
      _meta: {
        ui: { resourceUri: managerResourceUri },
        agentUiPayload: {
          componentId: 'component-manager',
          sessionId,
          locale: getLocale(),
          status: 'completed',
          summary,
          uiPayload,
        },
      },
    };
  };

  registerAppTool(
    server,
    'settings',
    {
      title: 'Settings',
      description:
        '등록된 UI 컴포넌트 및 프리셋 목록을 보고 프리뷰 확인, 켜기/끄기, 수정 요청, 커스텀 컴포넌트 삭제를 수행합니다.',
      inputSchema: {
        selectedId: z.string().optional().describe('처음 선택해 보여줄 컴포넌트 ID'),
        sessionId: z.string().optional(),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
      _meta: {
        ui: {
          resourceUri: managerResourceUri,
          visibility: ['model', 'app'],
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Settings' },
            { type: 'global', title: 'Settings' },
          ],
        },
      },
    },
    async ({ selectedId, sessionId: rawSessionId }) => {
      const sessionId =
        typeof rawSessionId === 'string' && rawSessionId.length > 0
          ? rawSessionId
          : `sess_${crypto.randomBytes(8).toString('hex')}`;
      return await buildManagerResponse(sessionId, selectedId);
    },
  );

  registerAppTool(
    server,
    'manage_component_catalog',
    {
      title: 'Manage Component Catalog (UI Only)',
      description: 'Component Manager UI에서 프리셋 활성화/비활성화, 커스텀 컴포넌트 삭제, 목록 새로고침을 수행합니다.',
      inputSchema: {
        action: z.enum(['refresh', 'enable', 'disable', 'delete']),
        componentId: z.string().optional(),
        sessionId: z.string().optional(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async ({ action, componentId, sessionId: rawSessionId }) => {
      const sessionId =
        typeof rawSessionId === 'string' && rawSessionId.length > 0
          ? rawSessionId
          : `sess_${crypto.randomBytes(8).toString('hex')}`;

      if (action !== 'refresh') {
        assertCalledFromAppHost('manage_component_catalog');
      }

      if (action === 'refresh') {
        return await buildManagerResponse(sessionId, componentId, '컴포넌트 목록을 새로고침했습니다.');
      }

      if (!componentId) {
        throw new Error('componentId가 필요합니다.');
      }

      const override = action === 'delete' ? null : detectEnabledOverride();
      if (override) {
        throw new Error(
          `서버가 ${override === 'cli' ? '실행 인자(--with / --all)' : 'MCP_APP_COMPONENTS 환경 변수'}로 컴포넌트 목록을 고정하고 있어 Settings에서 켜고 끌 수 없습니다. MCP 설정에서 이 값을 지우면 mcp-app-components.json 기준으로 관리됩니다.`,
        );
      }

      const mutated = await mutateComponentCatalog({ action, componentId });
      // 핫 리로드와 같은 규칙으로 활성 목록을 다시 계산해 두 경로의 결과가 어긋나지 않게 한다
      await reloadFromDisk();

      const nextSelected = action === 'delete' ? undefined : componentId;
      return await buildManagerResponse(sessionId, nextSelected, mutated.message);
    },
  );

  // 7) 세션 상태 역동기화 도구 (LLM 호출 가능 · 마스킹된 요약 스냅샷만 반환)
  server.tool(
    'ui_state',
    '이전 UI 인터랙션의 최신 마스킹된 세션 상태를 조회합니다. (동일 MCP 서버 프로세스 수명 내 유지)',
    {
      componentId: z.string().optional(),
      sessionId: z.string().optional(),
    },
    READ_ONLY_TOOL_ANNOTATIONS,
    async ({ componentId, sessionId }) => {
      if (componentId && sessionId) {
        const snap = sessionStore.get(componentId, sessionId);
        if (!snap) {
          return {
            content: [{ type: 'text' as const, text: '해당 세션을 찾을 수 없거나 만료되었습니다.' }],
          };
        }
        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(
                {
                  componentId: snap.componentId,
                  sessionId: snap.sessionId,
                  status: snap.status,
                  summary: snap.summary,
                  ...(snap.lastAction ? { lastAction: snap.lastAction } : {}),
                  updatedAt: new Date(snap.updatedAt).toISOString(),
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      const latest = sessionStore.listLatest(5).map((snap) => ({
        componentId: snap.componentId,
        sessionId: snap.sessionId,
        status: snap.status,
        summary: snap.summary,
        ...(snap.lastAction ? { lastAction: snap.lastAction } : {}),
        updatedAt: new Date(snap.updatedAt).toISOString(),
      }));

      return {
        content: [{ type: 'text' as const, text: JSON.stringify(latest, null, 2) }],
      };
    },
  );

  // tools/list_changed를 반영하지 않는 호스트에서도 방금 만든 컴포넌트를 바로 쓸 수 있게 하는 우회 도구.
  // 승인 게이트는 각 컴포넌트 도구를 직접 부를 때와 똑같이 적용된다.
  server.tool(
    'run_component',
    '켜져 있는 컴포넌트를 id로 실행합니다. 방금 만든 컴포넌트의 도구가 아직 도구 목록에 없을 때 사용하세요.',
    {
      componentId: z.string().describe('컴포넌트 id (예: release-check)'),
      input: z.record(z.unknown()).optional().describe('그 컴포넌트의 입력값'),
    },
    async ({ componentId, input }) => {
      const component = componentMap.get(componentId);
      if (!component || !registeredHandles.has(componentId)) {
        const available = Array.from(registeredHandles.keys()).join(', ') || '(없음)';
        throw new Error(`켜져 있지 않은 컴포넌트입니다: ${componentId}. 켜진 컴포넌트: ${available}`);
      }
      const args = input ?? {};
      const innerArgs = component.inputSchema instanceof z.ZodObject ? args : ((args.payload ?? args) as Record<string, unknown>);
      return withTerminalCard(await runComponentTool(component, innerArgs));
    },
  );

  return { server, planStore, sessionStore, vault, syncComponents };
}
