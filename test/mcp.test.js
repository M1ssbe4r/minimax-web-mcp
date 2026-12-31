import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('MCP stdio handshake exposes tools without a login', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'minimax-web-test-'));
  const transport = new StdioClientTransport({ command: process.execPath, args: [resolve('src/cli.js'), 'serve'], env: { PATH: process.env.PATH, MINIMAX_WEB_DATA_DIR: dir, MINIMAX_REGION: 'cn' } });
  const client = new Client({ name: 'test-client', version: '1' });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map(t => t.name).sort(), ['minimax_login', 'web_fetch', 'web_search']);
    const result = await client.callTool({ name: 'web_fetch', arguments: { url: 'http://127.0.0.1/' } });
    assert.equal(result.isError, true);
  } finally { await client.close(); await rm(dir, { recursive: true, force: true }); }
});

test('HTTP transport requires bearer token and supports MCP handshake', async () => {
  const { spawn } = await import('node:child_process');
  const { createServer } = await import('node:net');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const listener = createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const dir = await mkdtemp(join(tmpdir(), 'minimax-http-test-'));
  const token = 'a'.repeat(40);
  const processChild = spawn(process.execPath, [resolve('src/cli.js'), 'http'], { env: { ...process.env, MINIMAX_WEB_DATA_DIR: dir, MINIMAX_REGION: 'cn', MINIMAX_MCP_TOKEN: token, MINIMAX_MCP_PORT: String(port) }, stdio: ['ignore', 'ignore', 'pipe'] });
  const client = new Client({ name: 'http-test', version: '1' });
  try {
    await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('HTTP server did not start')), 5000); processChild.stderr.on('data', data => { if (String(data).includes('listening')) { clearTimeout(timer); resolve(); } }); processChild.once('exit', code => { clearTimeout(timer); reject(new Error(`server exited: ${code}`)); }); });
    const url = `http://127.0.0.1:${port}/mcp`;
    assert.equal((await fetch(url, { method: 'POST' })).status, 401);
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map(t => t.name).sort(), ['minimax_login', 'web_fetch', 'web_search']);
  } finally { await client.close().catch(() => {}); processChild.kill(); await rm(dir, { recursive: true, force: true }); }
});
