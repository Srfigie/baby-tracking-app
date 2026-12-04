import test from 'node:test';
import assert from 'node:assert/strict';
import relay from '../cloudflare/relay.js';

const env = {
  APP_ORIGIN: 'https://srfigie.github.io',
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/test/exec',
};
const echo = 'https://script.googleusercontent.com/macros/echo?user_content_key=test';
const request = (origin, body = '{}') => new Request('https://milky-way-relay.example/', {
  method: 'POST',
  headers: {Origin: origin, 'Content-Type': 'text/plain;charset=utf-8'},
  body,
});

test('relay retries a failed read once but never retries an append', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('Upstream unavailable');
  });
  assert.equal((await relay.fetch(request(env.APP_ORIGIN, '{"action":"read"}'), env)).status, 502);
  assert.equal(upstream.mock.callCount(), 2);
  assert.equal((await relay.fetch(request(env.APP_ORIGIN, '{"action":"append"}'), env)).status, 502);
  assert.equal(upstream.mock.callCount(), 3);
});

test('relay forwards the POST once and retrieves JSON from the Google redirect', async t => {
  const expected = {ok:false,code:'unauthorized'};
  const upstream = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === env.APPS_SCRIPT_URL) {
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'manual');
      assert.equal(await new Response(options.body).text(), '{}');
      return Response.redirect(echo, 302);
    }
    assert.equal(String(url), echo);
    assert.equal(options.body, undefined);
    return Response.json(expected);
  });
  const response = await relay.fetch(request(env.APP_ORIGIN), env);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), env.APP_ORIGIN);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), expected);
  assert.equal(upstream.mock.callCount(), 2);
});

test('relay rejects other browser origins and does not follow unexpected redirects', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.redirect('https://accounts.google.com/', 302));
  assert.equal((await relay.fetch(request('https://other.example'), env)).status, 403);
  assert.equal(upstream.mock.callCount(), 0);
  assert.equal((await relay.fetch(request(env.APP_ORIGIN), env)).status, 502);
  assert.equal(upstream.mock.callCount(), 1);
});
