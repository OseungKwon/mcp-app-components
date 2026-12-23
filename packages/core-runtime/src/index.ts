import { startAgentUiRuntimeServer } from './cli.js';

export * from './protocol.js';
export * from './i18n.js';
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
export { startAgentUiRuntimeServer } from './cli.js';

// 엔트리포인트로 직접 실행된 경우에만 stdio MCP 서버 시작
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  void startAgentUiRuntimeServer();
}
