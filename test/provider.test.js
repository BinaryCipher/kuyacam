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

test('getManifest keeps its call signature and uses direct Akamai with the stored token and User-Agent', async () => {
  const token = `hdntl=exp=${Math.floor(Date.now() / 1000) + 3600}~id=fixture`;
  provider.tokens.store.all = { token, params: token, userAgent: 'Fixture Agent' };
  const originalFetch = global.fetch;
  let requestUrl;
  let requestHeaders;
  global.fetch = async (url, options) => {
    requestUrl = url;
    requestHeaders = options.headers;
    return {
      ok: true,
      status: 200,
      text: async () => '<MPD><BaseURL>https://cdn.example/</BaseURL><AdaptationSet contentType="video"><Representation id="high" height="1080"></Representation><Representation id="low" height="720"></Representation></AdaptationSet><AdaptationSet contentType="audio"><Representation id="audio"></Representation></AdaptationSet></MPD>'
    };
  };

  try {
    const manifest = await provider.getManifest('all', 's4', 720, true);
    assert.equal(new URL(requestUrl).hostname, 'absp-live.akamaized.net');
    assert.ok(new URL(requestUrl).search.includes(token));
    assert.equal(requestHeaders['User-Agent'], 'Fixture Agent');
    assert.match(manifest, /<MPD>/);
    assert.match(manifest, /height="720"/);
    assert.doesNotMatch(manifest, /height="1080"|contentType="audio"/);
  } finally {
    global.fetch = originalFetch;
    delete provider.tokens.store.all;
  }
});

test('getManifest surfaces Akamai errors without requesting an external proxy', async () => {
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async url => {
    requests.push(url);
    return { ok: false, status: 503 };
  };

  try {
    await assert.rejects(
      provider.getManifest('all', 's4', 720, true),
      /Akamai manifest returned HTTP 503/
    );
    assert.equal(requests.length, 1);
    assert.equal(new URL(requests[0]).hostname, 'absp-live.akamaized.net');
  } finally {
    global.fetch = originalFetch;
  }
});
