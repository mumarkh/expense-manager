// Has VirusTotal check a file with about 70 antivirus programs, and fails if any of them flags it.
// Usage: VT_API_KEY=... node scripts/scan-apk.mjs expense-manager.apk
// The Android workflow runs it before publishing. The free key allows 4 requests a minute, hence the waits.
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

const { VT_API_KEY: key, VT_URL: api = 'https://www.virustotal.com/api/v3', GITHUB_STEP_SUMMARY: summary } = process.env;
const wait = Number(process.env.VT_WAIT_MS ?? 20000), tries = 45; // up to 15 minutes
const file = process.argv[2];
const say = text => { console.log(text); if (summary) appendFileSync(summary, text + '\n'); };

async function call(path, options = {}) {
  const res = await fetch(api + path, { ...options, headers: { 'x-apikey': key } });
  if (!res.ok) throw new Error(`VirusTotal answered ${res.status} to ${path.split('/')[1]}`);
  return (await res.json()).data;
}

const bytes = readFileSync(file);
const sha = createHash('sha256').update(bytes).digest('hex');
const form = new FormData();
form.set('file', new Blob([bytes]), basename(file));

const { id } = await call('/files', { method: 'POST', body: form });
let done;
for (let i = 0; i < tries && !done; i++) {
  await new Promise(r => setTimeout(r, wait));
  const { attributes: a } = await call('/analyses/' + encodeURIComponent(id));
  if (a.status === 'completed') done = a;
}
if (!done) throw new Error('VirusTotal did not finish in time. Nothing was published: run this job again.');

const flags = Object.values(done.results).filter(r => r.category === 'malicious' || r.category === 'suspicious');
const checked = Object.values(done.results).filter(r => flags.includes(r) || ['undetected', 'harmless'].includes(r.category)).length;
if (!checked) throw new Error('VirusTotal gave no results. Nothing was published: run this job again.');
if (flags.length) {
  say(`❌ ${flags.length} of ${checked} antivirus programs flagged this app, so it was not published:`);
  for (const f of flags) say(`- ${f.engine_name}: ${f.result}`);
} else say(`✅ None of ${checked} antivirus programs flagged this app.`);
say(`Report: https://www.virustotal.com/gui/file/${sha}`);
process.exitCode = flags.length ? 1 : 0;
