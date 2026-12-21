import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  loadComponentsFromDisk,
  prepareUserHome,
  resolveEnabledComponents,
  watchComponentsDirectory,
} from './component-loader.js';
import { createAgentUiRuntimeServer } from './server.js';

export * from './protocol.js';
export * from './types.js';
export * from './ui-document.js';
export * from './action-plan-store.js';
export * from './run-command.js';
export * from './component-kit.js';
export * from './session-store.js';
export * from './component-catalog.js';
export * from './component-loader.js';
export * from './adapters/terminal-card.js';
export * from './adapters/overlay-ipc-client.js';
export * from './security/secret-vault.js';
export * from './security/network-guard.js';
export * from './server.js';

export async function startAgentUiRuntimeServer(): Promise<void> {
  try {
    const { migratedFrom } = await prepareUserHome();
    if (migratedFrom) {
      process.stderr.write(`[mcp-app-components] 설정 파일을 사용자 폴더로 옮겼습니다 (원본: ${migratedFrom})\n`);
    }
  } catch (err) {
    process.stderr.write(
      `[mcp-app-components] 사용자 폴더를 준비하지 못했습니다: ${err instanceof Error ? err.message : String(err)}\n`,
    );
  }
  const enabledIds = await resolveEnabledComponents();
  const initialComponents = await loadComponentsFromDisk({ enabledIds });
  const { server, syncComponents } = createAgentUiRuntimeServer(initialComponents);
  const transport = new StdioServerTransport();
  await server.connect(transport);

  let reloading = false;
  let pendingReload = false;

  const reloadComponents = async () => {
    if (reloading) {
      pendingReload = true;
      return;
    }
    reloading = true;
    try {
      const nextEnabledIds = await resolveEnabledComponents();
      const next = await loadComponentsFromDisk({ cacheBust: true, enabledIds: nextEnabledIds });
      const diff = syncComponents(next);
      if (diff.added.length > 0 || diff.updated.length > 0 || diff.removed.length > 0) {
        process.stderr.write(
          `[mcp-app-components] hot-reloaded components (added=${diff.added.join(',') || '-'}, updated=${diff.updated.join(',') || '-'}, removed=${diff.removed.join(',') || '-'})\n`,
        );
      }
    } catch (err) {
      process.stderr.write(
        `[mcp-app-components] hot-reload skipped (build in progress or error): ${err instanceof Error ? err.message : String(err)}\n`,
      );
    } finally {
      reloading = false;
      if (pendingReload) {
        pendingReload = false;
        void reloadComponents();
      }
    }
  };

  const stopWatching =
    process.env.AGENT_UI_DISABLE_HOT_RELOAD === '1'
      ? () => {}
      : watchComponentsDirectory(() => {
          void reloadComponents();
        });

  const shutdown = () => {
    stopWatching();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// 엔트리포인트로 직접 실행된 경우에만 stdio MCP 서버 시작
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  void startAgentUiRuntimeServer();
}
