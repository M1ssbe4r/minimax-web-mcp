import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertPublicUrl, localFetch, webFetch } from '../src/web.js';
import { matrixRequest } from '../src/matrix.js';
const publicLookup = async () => [{ address: '8.8.8.8', family: 4 }];

test('Matrix refreshes rejected token exactly once and posts search arguments', async () => {
  const calls = []; let count = 0;
  const auth = { async getAccessToken() { return { accessToken: ++count === 1 ? 'old' : 'new', generation: count, loginEpoch: 'same' }; }, async handleUnauthorized(info) { assert.equal(info.generation, 1); return 'retry'; } };
  const fetchImpl = async (url, options) => { calls.push({ url, options }); return calls.length === 1 ? new Response('', { status: 401 }) : Response.json({ base_resp: { status_code: 0 }, results: [{ title: 'test' }] }); };
  const result = await matrixRequest(auth, 'https://example.test', 'web_search', { query: 'example' }, { fetchImpl });
  assert.equal(calls.length, 2); assert.equal(calls[1].options.headers.Authorization, 'Bearer new');
  assert.match(calls[0].url, /\/mavis\/api\/v1\/mcp\/web_search$/); assert.equal(JSON.parse(calls[0].options.body).query, 'example');
  assert.equal(result.results[0].title, 'test'); assert.equal(result.base_resp, undefined);
});

test('search rejects business errors without exposing token', async () => {
  const auth = { async getAccessToken() { return { accessToken: 'secret' }; } };
  await assert.rejects(matrixRequest(auth, 'https://example.test', 'web_search', {}, { fetchImpl: async () => Response.json({ base_resp: { status_code: 403, status_msg: 'secret' } }) }), /service error 403/);
});

test('rejects private IPs, credentials and public to private redirects', async () => {
  await assert.rejects(assertPublicUrl('http://127.0.0.1/'));
  await assert.rejects(assertPublicUrl('http://[::1]/'));
  await assert.rejects(assertPublicUrl('https://user:pass@example.com', publicLookup));
  await assert.rejects(localFetch({ url: 'https://example.com/' }, { lookup: publicLookup, fetchImpl: async () => new Response('', { status: 302, headers: { location: 'http://127.0.0.1' } }) }));
});

test('local fetch accepts text and caps response at two MiB', async () => {
  const result = await localFetch({ url: 'https://example.com/' }, { lookup: publicLookup, fetchImpl: async () => new Response('a'.repeat(2 * 1024 * 1024 + 10), { headers: { 'content-type': 'text/plain' } }) });
  assert.equal(result.via, 'local'); assert.equal(result.truncated, true); assert.equal(result.content.length, 2 * 1024 * 1024);
});

test('server fetch forwards URL using MiniMax bearer token', async () => {
  const auth = { async getAccessToken() { return { accessToken: 'example' }; } };
  const result = await webFetch(auth, 'https://example.test', { url: 'https://example.com' }, { mode: 'server', lookup: publicLookup, fetchImpl: async (url, opts) => { assert.match(url, /web_fetch$/); assert.equal(JSON.parse(opts.body).url, 'https://example.com'); return Response.json({ status: 'ok', content: 'hello' }); } });
  assert.equal(result.via, 'minimax'); assert.equal(result.content, 'hello');
});
