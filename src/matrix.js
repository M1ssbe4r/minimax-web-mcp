export async function matrixRequest(auth, baseUrl, name, body, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  async function send(lease) {
    return fetchImpl(`${baseUrl}/mavis/api/v1/mcp/${name}`, {
      method: 'POST', headers: { 'Authorization': `Bearer ${lease.accessToken}`, 'Content-Type': 'application/json', 'User-Agent': 'MiniMaxAgent' },
      body: JSON.stringify(body), signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(name === 'web_fetch' ? 25000 : 120000)]) : AbortSignal.timeout(name === 'web_fetch' ? 25000 : 120000),
    });
  }
  let lease = await auth.getAccessToken({ minValidityMs: 60000 });
  let response = await send(lease);
  if (response.status === 401) {
    await response.body?.cancel();
    const action = await auth.handleUnauthorized({ generation: lease.generation, loginEpoch: lease.loginEpoch });
    if (action !== 'retry') throw new Error('MiniMax login expired. Run the login command again.');
    const next = await auth.getAccessToken({ minValidityMs: 60000 });
    if (lease.loginEpoch && next.loginEpoch !== lease.loginEpoch) throw new Error('MiniMax login changed during request.');
    lease = next;
    response = await send(lease);
  }
  if (!response.ok) throw new Error(`MiniMax ${name} returned HTTP ${response.status}.`);
  let payload;
  try { payload = await response.json(); } catch { throw new Error(`MiniMax ${name} returned invalid JSON.`); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('MiniMax returned an invalid response.');
  const code = payload.base_resp?.status_code ?? payload.code ?? 0;
  if (typeof code === 'number' && code !== 0) throw new Error(`MiniMax ${name} returned service error ${code}.`);
  if (payload.errorCode) throw new Error(`MiniMax ${name} rejected this account or request.`);
  if (name === 'web_search' && typeof payload.code === 'number' && payload.code >= 400 && (!Array.isArray(payload.results) || payload.results.length === 0)) throw new Error(`MiniMax web_search returned service error ${payload.code}.`);
  const { base_resp, ...result } = payload;
  return result;
}
