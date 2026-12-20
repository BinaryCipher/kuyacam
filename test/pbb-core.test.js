const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

function loadPlayer() {
  const browserWindow = {
    crypto: { subtle: { importKey: async () => ({}) } }
  };
  const context = {
    window: browserWindow,
    document: { addEventListener() {} },
    clearInterval,
    setInterval,
    clearTimeout,
    setTimeout
  };
  const source = fs.readFileSync(path.join(__dirname, '..', 'pbb-core.js'), 'utf8');
  vm.runInNewContext(source, context);
  return browserWindow;
}

test('fallback player defaults to local manifest routes', () => {
  const playerWindow = loadPlayer();

  assert.deepEqual(
    Array.from(playerWindow.PBB_CAMERAS, camera => camera.mpdUrl),
    ['/manifest/all.mpd', '/manifest/din.mpd', '/manifest/ext.mpd', '/manifest/main.mpd']
  );
});

test('fallback player reports a local manifest failure without trying another source', async () => {
  const playerWindow = loadPlayer();
  const player = new playerWindow.PBBStream({
    video: { pause() {}, removeAttribute() {}, load() {} }
  });
  const requests = [];
  player._fetch = async url => {
    requests.push(url);
    throw new Error('local manifest unavailable');
  };

  await assert.rejects(player.start(1), /local manifest unavailable/);
  assert.deepEqual(requests, ['/manifest/all.mpd?srv=s1']);
});
