const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, test } = require('node:test');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kuyacam-provider-tests-'));
process.env.KUYACAM_TOKENS_FILE = path.join(tempDir, 'tokens.json');
const provider = require('../provider');

after(() => {
  provider.agent.destroy();
  delete process.env.KUYACAM_TOKENS_FILE;
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('manifest errors are surfaced without falling back to an external proxy', async () => {
  const originalFetch = global.fetch;
  let requestUrl;
  let calls = 0;
  global.fetch = async url => {
    requestUrl = url;
    calls += 1;
    return { ok: false, status: 503 };
  };

  try {
    await assert.rejects(provider.getManifest('all'), /Akamai manifest returned HTTP 503/);
    assert.equal(new URL(requestUrl).hostname, 'absp-live.akamaized.net');
    assert.equal(calls, 1);
  } finally {
    global.fetch = originalFetch;
  }
});
