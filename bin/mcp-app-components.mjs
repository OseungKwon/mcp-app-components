#!/usr/bin/env node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');

async function installAntigravity() {
  const pluginsDir = process.env.ANTIGRAVITY_PLUGINS_DIR?.trim() || path.join(os.homedir(), '.gemini', 'config', 'plugins');
  const dest = path.join(pluginsDir, 'mcp-app-components');
  const files = [
    [path.join(pkgRoot, 'plugins', 'antigravity', 'plugin.json'), path.join(dest, 'plugin.json')],
    [path.join(pkgRoot, 'plugins', 'antigravity', 'mcp_config.json'), path.join(dest, 'mcp_config.json')],
    [path.join(pkgRoot, 'plugins', 'antigravity', 'rules', 'AGENTS.md'), path.join(dest, 'rules', 'AGENTS.md')],
    [path.join(pkgRoot, 'skills', 'mcp-app-component', 'SKILL.md'), path.join(dest, 'skills', 'mcp-app-component', 'SKILL.md')],
  ];
  for (const [src, target] of files) {
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(src, target);
  }
  console.log(`Installed Antigravity plugin to ${dest}`);
  console.log('Enable "mcp-app-components" in Customizations / Plugins (restart Antigravity if it does not appear immediately).');
}

if (process.argv[2] === 'install') {
  const target = process.argv[3];
  if (target === 'antigravity') {
    await installAntigravity();
  } else {
    console.error('Usage: npx -y mcp-app-components@latest install antigravity');
    process.exit(1);
  }
} else {
  const { startAgentUiRuntimeServer } = await import('../packages/core-runtime/dist/cli.js');
  void startAgentUiRuntimeServer();
}
