import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  loadComponentsFromDisk,
  prepareUserHome,
  resolveEnabledComponents,
  watchComponentsDirectory,
} from './component-loader.js';
import { createAgentUiRuntimeServer } from './server.js';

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
