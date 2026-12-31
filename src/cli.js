#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { config, makeAuth } from './auth.js';
import { matrixRequest } from './matrix.js';
import { webFetch } from './web.js';
import { LoginCoordinator } from './login.js';

const settings = config();
const auth = makeAuth(settings);
const command = process.argv[2] || 'serve';
if (command === 'login') {
  await auth.login({ onDeviceAuthorization(prompt) {
    console.error(`Open: ${prompt.verificationUriComplete || prompt.verificationUri}\nCode: ${prompt.userCode}\nExpires in ${prompt.expiresInSec} seconds.`);
  } });
  console.error('MiniMax login completed.');
} else if (command === 'status') {
  const status = await auth.getStatus();
  console.log(JSON.stringify({ status: status.status, region: settings.region, expiresAtMs: status.expiresAtMs ?? null }));
} else if (command === 'logout') {
  await auth.logout({ revoke: true });
  console.error('Signed out.');
} else if (command === 'serve' || command === 'http') {
  const login = new LoginCoordinator(auth, settings.region);
  const mode = process.env.MINIMAX_WEB_FETCH_MODE || 'local';
  if (!['local', 'server'].includes(mode)) throw new Error('MINIMAX_WEB_FETCH_MODE must be local or server');
  function createMcpServer() {
  const server = new McpServer({ name: 'minimax-web', version: '0.1.0' });
  function result(handler) { return async (args, extra) => {
    try { const value = await handler(args, extra.signal); return { content: [{ type: 'text', text: JSON.stringify(value) }] }; }
    catch (error) { return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : 'Tool request failed.' }] }; }
  }; }
  server.registerTool('minimax_login', {
    description: 'Start MiniMax browser device authorization or check its status. For start, show verificationUrl to the user and ask them to open it in a browser, sign in and confirm authorization. They can use another device. Never ask for their password or SMS code. Call status after they confirm. The server must remain running until authorization completes.',
    inputSchema: { action: z.enum(['start', 'status']).default('start') },
  }, result(({ action }) => action === 'status' ? login.status() : login.start()));
  server.registerTool('web_search', {
    description: 'Search the web using the signed-in MiniMax account.',
    inputSchema: { query: z.string().min(1), count: z.number().int().positive().optional(), freshness: z.enum(['noLimit', 'day', 'week', 'month', 'year']).optional(), search_type: z.enum(['search', 'videos', 'places', 'news', 'shopping']).optional() },
  }, result((args, signal) => matrixRequest(auth, settings.baseUrl, 'web_search', args, { signal })));
  server.registerTool('web_fetch', {
    description: 'Fetch a public HTTP(S) page. Local mode reads it directly; server mode uses the MiniMax account for GET.',
    inputSchema: { url: z.string().url(), method: z.enum(['GET', 'HEAD']).optional() },
  }, result((args, signal) => webFetch(auth, settings.baseUrl, args, { mode, signal })));
  return server;
  }
  if (command === 'serve') {
    await createMcpServer().connect(new StdioServerTransport());
  } else {
    const token = process.env.MINIMAX_MCP_TOKEN || '';
    if (Buffer.byteLength(token) < 32) throw new Error('MINIMAX_MCP_TOKEN must be at least 32 bytes for HTTP mode.');
    const tokenBytes = Buffer.from(`Bearer ${token}`);
    const port = Number(process.env.MINIMAX_MCP_PORT || 8787);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid MINIMAX_MCP_PORT.');
    const host = process.env.MINIMAX_MCP_HOST || '127.0.0.1';
    const http = createServer(async (req, res) => {
      const supplied = Buffer.from(req.headers.authorization || '');
      if (supplied.length !== tokenBytes.length || !timingSafeEqual(supplied, tokenBytes)) {
        res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end(); return;
      }
      if (req.url !== '/mcp') { res.writeHead(404).end(); return; }
      if (req.method !== 'POST') { res.writeHead(405).end(); return; }
      const server = createMcpServer();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => { void transport.close(); void server.close(); });
      try { await server.connect(transport); await transport.handleRequest(req, res); }
      catch { if (!res.headersSent) res.writeHead(500).end('Internal server error'); }
    });
    http.listen(port, host, () => console.error(`MiniMax MCP HTTP listening on ${host}:${port}`));
  }
} else {
  console.error('Usage: node src/cli.js [serve|http|login|status|logout]');
  process.exitCode = 2;
}
