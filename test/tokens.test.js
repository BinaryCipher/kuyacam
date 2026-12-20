const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, test } = require('node:test');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kuyacam-token-tests-'));
process.env.KUYACAM_TOKENS_FILE = path.join(tempDir, 'tokens.json');
const { TokenManager } = require('../tokens');

after(() => {
  delete process.env.KUYACAM_TOKENS_FILE;
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function createManager() {
  return new TokenManager({
    cam1: { name: 'Camera 1', baseUrl: 'https://cdn.example/cam1/' },
    cam2: { name: 'Camera 2', baseUrl: 'https://cdn.example/cam2/' }
  });
}

test('parses and uses User-Agent from quoted N_m3u8DL-RE header arguments', async () => {
  const manager = createManager();
  const token = `hdntl=exp=${Math.floor(Date.now() / 1000) + 3600}~id=test`;
  const command = `N_m3u8DL-RE "https://cdn.example/cam1/manifest.mpd?${token}" --header 'User-Agent: Test Browser/1.0'`;

  const parsed = manager.parse(command);

  assert.equal(parsed.alias, 'cam1');
  assert.equal(parsed.token, token);
  assert.equal(parsed.userAgent, 'Test Browser/1.0');

  const originalFetch = global.fetch;
  let requestHeaders;
  global.fetch = async (url, options) => {
    requestHeaders = options.headers;
    return { ok: true, status: 200, text: async () => '<MPD></MPD>' };
  };
  try {
    const result = await manager.validate(parsed.alias, parsed.params, parsed.userAgent);
    assert.equal(result.ok, true);
    assert.equal(requestHeaders['User-Agent'], 'Test Browser/1.0');
  } finally {
    global.fetch = originalFetch;
  }
});

test('uses and persists command User-Agent for selected tokens, preserving it on token-only updates', async () => {
  const manager = createManager();
  const token = `hdntl=exp=${Math.floor(Date.now() / 1000) + 3600}~id=test`;
  const command = `N_m3u8DL-RE "https://cdn.example/cam1/manifest.mpd?${token}" -H "User-Agent: Test Browser/1.0"`;
  let validatedUserAgent;
  manager.validate = async (alias, params, userAgent) => {
    validatedUserAgent = userAgent;
    return { ok: true, status: 200, message: 'Manifest OK' };
  };

  await manager.apply(command, { applyAll: true });

  assert.equal(validatedUserAgent, 'Test Browser/1.0');
  assert.equal(manager.getHeaders('cam1')['User-Agent'], 'Test Browser/1.0');
  assert.equal(manager.getHeaders('cam2')['User-Agent'], 'Test Browser/1.0');

  await manager.apply(token, { alias: 'cam1' });

  assert.equal(manager.getHeaders('cam1')['User-Agent'], 'Test Browser/1.0');
});

test('extracts and applies the ClearKey from a short -k command argument', async () => {
  const manager = createManager();
  const token = `hdntl=exp=${Math.floor(Date.now() / 1000) + 3600}~id=test`;
  const kid = '0123456789abcdef0123456789abcdef';
  const key = 'fedcba9876543210fedcba9876543210';
  const command = `N_m3u8DL-RE "https://cdn.example/cam1/manifest.mpd?${token}" -k "${kid}:${key}"`;
  const keyChanges = [];
  manager.onKeyChange = (...args) => keyChanges.push(args);
  manager.validate = async () => ({ ok: true, status: 200, message: 'Manifest OK' });

  const parsed = manager.parse(command);
  assert.equal(parsed.kid, kid);
  assert.equal(parsed.key, key);
  const parsedLongOption = manager.parse(command.replace(`-k "${kid}:${key}"`, `--key "${kid}:${key}"`));
  assert.equal(parsedLongOption.kid, kid);
  assert.equal(parsedLongOption.key, key);

  const result = await manager.apply(command, { applyAll: true });

  assert.equal(result.keyChanged, true);
  assert.equal(result.keyAlias, 'cam1');
  assert.deepEqual(keyChanges, [['cam1', kid, key]]);
  assert.deepEqual(manager.keys.cam1, { kid, key });
});
