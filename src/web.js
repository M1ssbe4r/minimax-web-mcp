import dns from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { Agent, fetch as undiciFetch } from 'undici';
import { matrixRequest } from './matrix.js';

function publicAddress(address) {
  try {
    let ip = ipaddr.parse(address);
    if (ip.kind() === 'ipv6' && ip.isIPv4MappedAddress()) ip = ip.toIPv4Address();
    return ip.range() === 'unicast';
  } catch { return false; }
}
export async function assertPublicUrl(value, lookup = dns.lookup) {
  let url;
  try { url = new URL(value); } catch { throw new Error('URL must be an absolute HTTP or HTTPS URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only HTTP(S) URLs without credentials are allowed.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) throw new Error('Private, local, and reserved addresses are not allowed.');
  return url;
}
const dispatcher = new Agent({ connect: { lookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true, verbatim: true }).then(addresses => {
    if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) return callback(new Error('Private, local, and reserved addresses are not allowed.'));
    if (options.all) return callback(null, addresses);
    const chosen = addresses.find(a => !options.family || a.family === options.family);
    if (!chosen) return callback(new Error('No public address for requested IP family.'));
    callback(null, chosen.address, chosen.family);
  }, callback);
} } });

export async function localFetch(input, options = {}) {
  let url = await assertPublicUrl(input.url, options.lookup);
  const method = input.method || 'GET';
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000);
  const fetchImpl = options.fetchImpl || undiciFetch;
  for (let i = 0; i <= 20; i++) {
    const response = await fetchImpl(url, { method, headers: { 'User-Agent': 'MiniMaxAgent' }, redirect: 'manual', signal, dispatcher });
    const location = response.headers.get('location');
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      await response.body?.cancel();
      if (i === 20) throw new Error('Too many redirects.');
      url = await assertPublicUrl(new URL(location, url).href, options.lookup);
      continue;
    }
    const contentType = response.headers.get('content-type') || '';
    if (method === 'HEAD') return { via: 'local', status: response.status, finalUrl: url.href, contentType };
    if (!/^(text\/|application\/(?:json|xml|javascript|x-javascript|x-www-form-urlencoded)\b|application\/[^;]+\+(?:json|xml)\b)/i.test(contentType)) {
      await response.body?.cancel();
      throw new Error(`Non-text response: ${contentType || 'unknown content type'}.`);
    }
    const reader = response.body?.getReader();
    const chunks = []; let size = 0; let truncated = false; const limit = 2 * 1024 * 1024;
    if (reader) try { while (true) {
      const { value, done } = await reader.read(); if (done) break;
      const remaining = limit - size;
      if (value.length > remaining) { chunks.push(value.subarray(0, remaining)); size += remaining; truncated = true; break; }
      chunks.push(value); size += value.length;
    } } finally { if (truncated) await reader.cancel(); reader.releaseLock(); }
    return { via: 'local', status: response.status, finalUrl: url.href, contentType, truncated, content: Buffer.concat(chunks).toString('utf8') };
  }
}

export async function webFetch(auth, baseUrl, input, options = {}) {
  if (options.mode === 'server' && (input.method || 'GET') === 'GET') {
    await assertPublicUrl(input.url, options.lookup);
    const result = await matrixRequest(auth, baseUrl, 'web_fetch', { url: input.url }, options);
    if (result.status !== 'ok') throw new Error(`MiniMax web_fetch returned status: ${String(result.status || 'unknown')}.`);
    return { via: 'minimax', ...result };
  }
  return localFetch(input, options);
}
