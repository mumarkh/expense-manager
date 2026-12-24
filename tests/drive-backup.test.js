'use strict';
// Backup to Google Drive: the app's side (with Google's address answered by the test),
// and the Google script itself run against a small stand-in for Drive.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { openApp, baseData, entry, teardown, checkScreen, openSettings } = require('./helpers');

after(teardown);

const URL_OK = 'https://script.google.com/macros/s/AKfycb_test-1/exec';
const spend = (amount, date) => entry('expense', amount, date, { accountId: 'hbl', categoryId: 'home', method: 'pos', action: 'pos' });

/** Opens the app at a fixed time, with Google's script answered here by `answer(body)`. */
async function open(data, { now = '2026-12-22T10:00:00', saved, answer = () => ({ ok: true }) } = {}) {
  const calls = [], google = { answer };
  const app = await openApp(data, { beforeLoad: async page => {
    await page.clock.setFixedTime(new Date(now));
    if (saved) await page.addInitScript(s => { if (!sessionStorage.getItem('d')) { sessionStorage.setItem('d', 1); localStorage.setItem('expense-manager-drive', JSON.stringify(s)); } }, saved);
    await page.route('https://script.google.com/**', route => {
      const body = JSON.parse(route.request().postData()), reply = google.answer(body);
      calls.push(body);
      return reply ? route.fulfill({ json: reply, headers: { 'access-control-allow-origin': '*' } }) : route.abort();
    });
  } });
  return { ...app, calls, google };
}
const on = more => ({ url: URL_OK, device: 'phone1', since: '2026-12-01T10:00:00Z', at: '2026-12-21T10:00:00Z', entries: 1, pending: true, later: '', ...more });
/** Goes to the last step of the setup, which holds the link. */
const lastStep = async page => { let n = 0; while (await page.isVisible('[data-stepnext]')) { await page.click('[data-stepnext]'); n++; } return n; };
const card = (page, sel = '#drive-card') => page.$eval(sel, e => e.innerText.replace(/\s+/g, ' '));

test('setting up checks the link, explains an old script, then backs up', async () => {
  const { page, context, errors, calls, google } = await open(baseData({ entries: [spend(100, '2026-12-01')] }));
  await openSettings(page, 'backup');
  await page.click('[data-drivesetup]');
  assert.match(await page.innerText('#sheet'), /Step 1 of 5/); assert.equal(await page.isVisible('#g-url'), false);
  assert.equal(await lastStep(page), 4);
  await page.fill('#g-url', 'https://example.com/exec'); await page.click('#sheet [type=submit]');
  assert.match(await page.innerText('#g-hint'), /not a web app link/);
  assert.equal(calls.length, 0);
  google.answer = () => ({ ok: false, error: 'email' });
  await page.fill('#g-url', URL_OK); await page.click('#sheet [type=submit]');
  await page.waitForFunction(() => /older version/.test(document.querySelector('#g-hint').textContent));
  google.answer = () => ({ ok: true });
  await page.click('#sheet [type=submit]');
  await page.waitForFunction(() => /Last backup: today, 10:00 am 1 entry/.test(document.querySelector('#drive-card').innerText.replace(/\s+/g, ' ')));
  const sent = calls.at(-1);
  assert.deepEqual([sent.action, sent.date, sent.entries, JSON.parse(sent.data).entries.length], ['backup', '2026-12-22', 1, 1]);
  assert.match(await page.innerText('#backup-card'), /in your Google Drive/);
  assert.equal(JSON.stringify(JSON.parse(sent.data)).includes('script.google.com'), false, 'the link is not in the backup');
  assert.deepEqual(errors, []);
  await context.close();
});

test('backs up once a day and only when something changed', async () => {
  const first = await open(baseData({ entries: [spend(100, '2026-12-01')] }), { saved: on() });
  await first.page.waitForFunction(() => driveBackup && !driveBackup.pending);
  assert.equal(first.calls.length, 1);
  await first.page.evaluate(() => { persist(); return driveSync(); });
  assert.equal(first.calls.length, 1, 'not twice on one day');
  assert.equal(await first.page.evaluate(() => driveBackup.pending), true, 'left for tomorrow');
  await first.context.close();
  const same = await open(baseData({ entries: [spend(100, '2026-12-01')] }), { saved: on({ pending: false }) });
  await same.page.waitForTimeout(200);
  assert.equal(same.calls.length, 0);
  await same.context.close();
  const empty = await open(baseData({ accounts: [{ id: 'cash', name: 'CASH', kind: 'cash', emoji: '💵', opening: 0 }] }), { saved: on() });
  await empty.page.evaluate(() => driveSync(true));
  assert.equal(empty.calls.length, 0, 'an empty app never replaces a good backup');
  await empty.context.close();
});

test('after 3 days without a backup Home says so, and Try now or Later answers it', async () => {
  const { page, context, google, errors } = await open(baseData({ entries: [spend(100, '2026-12-01')] }), { saved: on({ at: '2026-12-19T09:00:00Z' }), answer: () => null });
  await page.waitForFunction(() => /Could not reach/.test(document.querySelector('#drive-warning')?.innerText));
  assert.match(await card(page, '#drive-warning'), /No backup for 3 days/);
  await page.click('[data-drivelater]');
  assert.equal(await page.$('#drive-warning'), null);
  await page.evaluate(() => { driveBackup.later = ''; render(); });
  google.answer = () => ({ ok: true });
  await page.click('[data-drivenow]');
  await page.waitForSelector('#drive-warning', { state: 'detached' });
  assert.deepEqual(errors, []);
  await context.close();
});

test('a second phone has to be chosen on purpose', async () => {
  const d = baseData({ entries: [spend(100, '2026-12-01')] });
  const { page, context, dialogs, calls } = await open(d, { answer: b => (b.take ? { ok: true } : { ok: false, error: 'device' }) });
  await openSettings(page, 'backup');
  await page.click('[data-drivesetup]'); await lastStep(page); await page.fill('#g-url', URL_OK); await page.click('#sheet [type=submit]');
  await page.waitForFunction(() => driveBackup);
  assert.match(dialogs.at(-1), /Another phone or browser/);
  assert.equal(calls.at(-1).take, true);
  await page.click('[data-drivesetup]'); assert.equal(await page.isVisible('#g-url'), true);
  await page.click('[data-guide]'); assert.match(await page.innerText('#sheet'), /Step 1 of 4/); assert.equal(await lastStep(page), 3);
  await page.click('[data-driveoff]');
  assert.equal(await page.evaluate(() => localStorage.getItem('expense-manager-drive')), null);
  await context.close();
});

/* ---------- The script ---------- */

function script() {
  let clock = 0, n = 0;
  const props = {}, folders = [];
  const iter = a => { let i = 0; return { hasNext: () => i < a.length, next: () => a[i++] }; };
  const makeFolder = name => {
    const f = { id: 'f' + ++n, name, files: [], trashed: false, getId: () => f.id, isTrashed: () => f.trashed, getFiles: () => iter([...f.files]),
      createFile: (fname, text) => { const x = { name: fname, text, trashed: false, desc: '', at: ++clock, getName: () => x.name, setName: v => { x.name = v; }, isTrashed: () => x.trashed,
        setTrashed: v => { x.trashed = v; }, getDescription: () => x.desc, setDescription: v => { x.desc = v; }, getDateCreated: () => x.at }; f.files.push(x); return x; } };
    folders.push(f); return f;
  };
  const P = { getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; }, setProperties: o => Object.assign(props, o), getKeys: () => Object.keys(props), deleteProperty: k => { delete props[k]; } };
  const ctx = vm.createContext({ LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }, PropertiesService: { getScriptProperties: () => P },
    ScriptApp: { getProjectTriggers: () => [] }, ContentService: { MimeType: {}, createTextOutput: t => ({ setMimeType: () => t }) },
    DriveApp: { createFolder: makeFolder, getFolderById: id => { const f = folders.find(x => x.id === id); if (!f) throw new Error('gone'); return f; }, getFoldersByName: name => iter(folders.filter(f => f.name === name)) } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'google', 'monthly-statement.gs'), 'utf8'), ctx);
  const post = body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }));
  const data = JSON.stringify({ app: 'expense-manager', entries: [] });
  const backup = (date, entries = 10, more = {}) => post({ action: 'backup', device: 'a', date, entries, data, ...more });
  const names = () => folders.flatMap(f => f.files).filter(f => !f.trashed).map(f => f.name).sort();
  return { post, backup, names, folders, props };
}

test('script: keeps the last 7 days and one for each of 12 months, and touches nothing else', () => {
  const s = script();
  s.backup('2025-01-01');
  s.folders[0].createFile('my notes.json', 'x');
  for (let d = new Date(Date.UTC(2025, 0, 2)); d <= new Date(Date.UTC(2026, 5, 15)); d.setUTCDate(d.getUTCDate() + 1)) assert.deepEqual(s.backup(d.toISOString().slice(0, 10)), { ok: true });
  const left = s.names().filter(n => n !== 'my notes.json').map(n => n.slice(15, 25));
  assert.equal(s.folders.length, 1);
  assert.ok(s.names().includes('my notes.json'));
  assert.deepEqual(left, ['2025-07-31', '2025-08-31', '2025-09-30', '2025-10-31', '2025-11-30', '2025-12-31', '2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31',
    '2026-06-09', '2026-06-10', '2026-06-11', '2026-06-12', '2026-06-13', '2026-06-14', '2026-06-15']);
});

test('script: one copy a day, but a much smaller one never replaces a good one', () => {
  const s = script();
  s.backup('2026-06-01', 100); s.backup('2026-06-01', 101);
  assert.deepEqual(s.names(), ['expense-backup-2026-06-01.json']);
  s.backup('2026-06-01', 3);
  assert.deepEqual(s.names(), ['expense-backup-2026-06-01 2.json', 'expense-backup-2026-06-01.json']);
});

test('script: refuses another device unless told to, broken data and odd dates, and never returns a backup', () => {
  const s = script();
  assert.deepEqual(s.backup('2026-06-01'), { ok: true });
  assert.deepEqual(s.backup('2026-06-02', 10, { device: 'b' }), { ok: false, error: 'device' });
  assert.deepEqual(s.backup('2026-06-02', 10, { device: 'b', take: true }), { ok: true });
  assert.equal(s.backup('2026-06-03', 10, { device: 'b', data: '{"a":' }).ok, false);
  assert.equal(s.backup('2026-06-03', 10, { device: 'b', data: '{}' }).ok, false);
  assert.equal(s.backup('../../x', 10, { device: 'b' }).ok, false);
  assert.equal(s.names().length, 2);
  // Stopping the statement emails leaves the backups connected; a deleted folder is made again.
  s.post({ action: 'stop' });
  assert.equal(s.props.backupDevice, 'b');
  s.folders[0].trashed = true;
  assert.deepEqual(s.backup('2026-06-04', 10, { device: 'b' }), { ok: true });
  assert.equal(s.folders.length, 2);
});

test('the Drive screens are readable and easy to tap on a small phone', async () => {
  const { page, context } = await openApp(baseData());
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => { driveBackup = { url: 'x', device: 'a', since: '2026-01-01T10:00:00Z', at: '2026-01-02T10:00:00Z', entries: 2, pending: true, later: '' }; render(); });
  await checkScreen(page, '#view');
  await page.evaluate(() => openSettingsPage('backup')); await checkScreen(page, '#view');
  await page.evaluate(() => driveForm()); await checkScreen(page, '#sheet');
  await context.close();
});
