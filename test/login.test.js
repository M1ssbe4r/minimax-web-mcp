import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LoginCoordinator } from '../src/login.js';

function fixture() {
  let finish, fail, onPrompt; let calls = 0; let state = 'anonymous';
  const auth = {
    async getStatus() { return { status: state }; },
    login({ onDeviceAuthorization }) { calls++; onPrompt = onDeviceAuthorization; return new Promise((resolve, reject) => { finish = () => { state = 'authenticated'; resolve(); }; fail = reject; }); },
  };
  return { auth, prompt: () => onPrompt({ verificationUri: 'https://account.example/verify', verificationUriComplete: 'https://account.example/verify?user_code=ABCD', userCode: 'ABCD', expiresInSec: 300 }), finish: () => finish(), fail: () => fail(new Error('private failure details')), calls: () => calls };
}

test('login returns device URL immediately, shares pending login, then reports authenticated', async () => {
  const f = fixture(); let now = 1000; const login = new LoginCoordinator(f.auth, 'cn', () => now);
  const first = login.start(); const second = login.start();
  await Promise.resolve(); f.prompt();
  const response = await first;
  assert.deepEqual(await second, response); assert.equal(f.calls(), 1);
  assert.equal(response.status, 'pending'); assert.match(response.verificationUrl, /user_code=ABCD/);
  now += 10000; assert.equal((await login.status()).expiresInSec, 290);
  f.finish(); await new Promise(resolve => setImmediate(resolve));
  assert.equal((await login.status()).status, 'authenticated');
  assert.equal((await login.start()).status, 'authenticated'); assert.equal(f.calls(), 1);
});

test('failed pending login can be restarted without returning private error text', async () => {
  const f = fixture(); const login = new LoginCoordinator(f.auth, 'cn');
  const first = login.start(); await Promise.resolve(); f.prompt(); await first;
  f.fail(); await new Promise(resolve => setImmediate(resolve));
  const status = await login.status(); assert.equal(status.status, 'failed'); assert.doesNotMatch(JSON.stringify(status), /private failure/);
  const retry = login.start(); await Promise.resolve(); f.prompt(); assert.equal((await retry).status, 'pending'); assert.equal(f.calls(), 2);
  f.finish();
});
