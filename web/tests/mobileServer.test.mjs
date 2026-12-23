import assert from 'node:assert/strict';
import test from 'node:test';
import { probeServer, serverAddress } from '../src/services/mobileServer.ts';

test('normalizes server origins and rejects credentials and non-server URLs', () => {
  assert.equal(serverAddress(' http://192.168.1.2:8090/ '), 'http://192.168.1.2:8090');
  assert.equal(serverAddress('https://MY-MAC.local/'), 'https://my-mac.local');
  for (const value of ['', 'file:///tmp', 'https://user:pass@host', 'https://host/api', 'http://host/?token=x']) {
    assert.throws(() => serverAddress(value));
  }
});

test('probes without credentials and rejects unrelated or failing servers', async (t) => {
  const status = { initialized: true, hasPassword: true, hasStaticToken: false };
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://mac.local/api/system/status');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers, undefined);
    assert.equal(options.redirect, 'error');
    return Response.json(status);
  });
  assert.deepEqual(await probeServer('https://mac.local'), status);
  mock.mock.mockImplementation(async () => Response.json({}));
  await assert.rejects(probeServer('https://mac.local'), /Unexpected/);
  mock.mock.mockImplementation(async () => Response.json(status, { status: 503 }));
  await assert.rejects(probeServer('https://mac.local'), /unavailable/);
});
