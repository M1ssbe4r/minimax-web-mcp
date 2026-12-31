import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createMCodeAuthManager, resolveMCodeOAuthEndpointConfig } from '../dist/oauth-core.js';

export function config(env = process.env) {
  const region = env.MINIMAX_REGION || 'cn';
  if (!['cn', 'en'].includes(region)) throw new Error('MINIMAX_REGION must be cn or en');
  const dataDir = resolve(env.MINIMAX_WEB_DATA_DIR || join(homedir(), '.minimax-web-mcp'));
  return { region, dataDir, baseUrl: region === 'cn' ? 'https://code.minimax.cn' : 'https://code.minimax.io' };
}

export function makeAuth(options = config()) {
  const context = { buildEnv: 'prod', region: options.region };
  return createMCodeAuthManager({ ...context, dataDir: options.dataDir,
    endpoints: resolveMCodeOAuthEndpointConfig({}, context) });
}
