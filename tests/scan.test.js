'use strict';
// The antivirus check that runs before an Android release, against a stand-in for VirusTotal.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

async function scan(results, { status = 200, ready = 2 } = {}) {
  let asked = 0; const keys = new Set();
  const server = http.createServer((req, res) => {
    keys.add(req.headers['x-apikey']); req.resume();
    req.on('end', () => {
      res.writeHead(status, { 'content-type': 'application/json' });
      const done = req.method === 'GET' && ++asked >= ready;
      res.end(JSON.stringify({ data: { id: 'abc==', attributes: { status: done ? 'completed' : 'queued', results: done ? results : {} } } }));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'scan-')), 'app.apk');
  fs.writeFileSync(file, 'apk');
  const out = await new Promise(r => execFile(process.execPath, [path.join(__dirname, '..', 'scripts', 'scan-apk.mjs'), file],
    { env: { ...process.env, VT_API_KEY: 'secret-key', VT_URL: `http://127.0.0.1:${server.address().port}`, VT_WAIT_MS: '1', GITHUB_STEP_SUMMARY: '', NODE_USE_ENV_PROXY: '' } }, (e, o, err) => r({ code: e ? e.code : 0, text: o + err })));
  server.close();
  assert.deepEqual([...keys], ['secret-key']);
  assert.doesNotMatch(out.text, /secret-key/);
  return out;
}
const engine = (name, category, result = null) => ({ [name]: { engine_name: name, category, result } });

test('a clean file passes, and engines that cannot read it are not counted', async () => {
  const r = await scan({ ...engine('A', 'undetected'), ...engine('B', 'undetected'), ...engine('C', 'type-unsupported') });
  assert.equal(r.code, 0); assert.match(r.text, /None of 2 antivirus/);
});
test('one flag stops the release and says which program raised it', async () => {
  const r = await scan({ ...engine('A', 'undetected'), ...engine('B', 'malicious', 'Trojan.X') });
  assert.equal(r.code, 1); assert.match(r.text, /1 of 2 antivirus.*\n- B: Trojan\.X/);
});
test('no answer, a refused key or empty results also stop it', async () => {
  assert.equal((await scan({}, { status: 401 })).code, 1);
  assert.equal((await scan({}, { ready: 1000 })).code, 1);
  assert.equal((await scan({ ...engine('A', 'timeout') })).code, 1);
});
