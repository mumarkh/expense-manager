'use strict';
// Backup: saving to the device, sharing a copy, what is shown before restoring, and the reminder.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { openApp, baseData, entry, importFile, teardown, STORE_KEY } = require('./helpers');

after(teardown);

const LOG = 'expense-manager-v1-backup';
const daysAgo = n => new Date(Date.now() - n * 864e5).toISOString();
const spend = (note, made, more = {}) => entry('expense', 100, '2026-01-05', { accountId: 'hbl', categoryId: 'home', note, createdAt: made, ...more });
const log = page => page.evaluate(k => JSON.parse(localStorage.getItem(k)), LOG);
const settings = page => page.click('.tabs button[data-tab="settings"]');

/** Opens the app with the last backup noted, and browser or Android features replaced by `stub`. */
const open = (data, { last, stub, arg } = {}) => openApp(data, { beforeLoad: async p => {
  await p.addInitScript(([k, v]) => { if (v && !localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(v)); }, [LOG, last]);
  await p.addInitScript(stub || (() => { delete window.showSaveFilePicker; Object.defineProperty(navigator, 'canShare', { value: undefined }); }), arg);
} });

/** The Android app, with fake plugins. `result` is what the folder screen answers. */
const android = result => {
  window.__calls = [];
  const plugin = extra => ({ addListener: () => Promise.resolve({ remove() {} }), ...extra });
  window.Capacitor = { isNativePlatform: () => true, Plugins: {
    App: plugin({}),
    Filesystem: { writeFile: async o => { window.__calls.push(['write', o.path, JSON.parse(o.data).entries.length]); return { uri: 'file:///cache/' + o.path }; } },
    BackupFile: { save: async o => { window.__calls.push(['save', o.name]); if (result.error) throw new Error(result.error); return result; } },
    Share: { share: async o => { window.__calls.push(['share', o.files[0]]); if (result.cancelShare) throw new Error('Share canceled'); return {}; } },
  } };
};

test('Save downloads a file that can be restored, and notes the date', async () => {
  const { page, context, errors } = await open(baseData({ entries: [spend('Milk', daysAgo(1))] }));
  await settings(page);
  assert.match(await page.innerText('#backup-card'), /Last backup: none yet/);
  assert.equal(await page.locator('[data-share]').count(), 0, 'no Share button where the browser cannot share');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-export]')]);
  assert.match(download.suggestedFilename(), /^expense-backup-\d{4}-\d\d-\d\d\.json$/);
  const saved = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  assert.equal(saved.entries[0].note, 'Milk');
  await page.waitForSelector('#sheet:not([hidden])');
  assert.match(await page.innerText('#sheet'), /Backup saved[\s\S]*1 entry · look for it in your downloads/);
  await page.click('#sheet [data-close]');
  assert.match(await page.innerText('#backup-card'), /Last backup: today/);
  assert.equal((await log(page)).how, 'saved');
  await importFile(page, saved);
  assert.equal(await page.evaluate(() => db.entries[0].note), 'Milk');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Save on a computer asks for the folder; cancelling saves and notes nothing', async () => {
  const { page, context } = await open(baseData({ entries: [spend('Milk', daysAgo(1))] }), { stub: () => {
    window.__cancel = true; window.__written = '';
    window.showSaveFilePicker = async o => {
      if (window.__cancel) throw new DOMException('no', 'AbortError');
      return { name: o.suggestedName, createWritable: async () => ({ write: async t => { window.__written += t; }, close: async () => {} }) };
    };
  } });
  await settings(page);
  await page.click('[data-export]');
  await page.waitForTimeout(100);
  assert.equal(await page.isVisible('#sheet'), false);
  assert.equal(await log(page), null);
  await page.evaluate(() => { window.__cancel = false; });
  await page.click('[data-export]');
  await page.waitForSelector('#sheet:not([hidden])');
  assert.equal(await page.evaluate(() => JSON.parse(window.__written).entries.length), 1);
  await context.close();
});

test('Share in a browser sends a .txt, the type browsers allow; cancelling notes nothing', async () => {
  const { page, context, dialogs } = await open(baseData({ entries: [spend('Milk', daysAgo(1))] }), { stub: () => {
    window.__cancel = true;
    Object.defineProperty(navigator, 'canShare', { value: () => true });
    Object.defineProperty(navigator, 'share', { value: async o => { if (window.__cancel) throw new DOMException('no', 'AbortError'); window.__shared = [o.files[0].name, await o.files[0].text()]; } });
  } });
  await settings(page);
  await page.click('[data-share]');
  await page.waitForTimeout(100);
  assert.equal(await log(page), null);
  await page.evaluate(() => { window.__cancel = false; });
  await page.click('[data-share]');
  await page.waitForFunction(() => window.__shared);
  const [name, text] = await page.evaluate(() => window.__shared);
  assert.match(name, /\.txt$/);
  assert.equal(JSON.parse(text).entries.length, 1);
  assert.match(await page.innerText('#backup-card'), /Last backup: today[\s\S]*shared/);
  assert.deepEqual(dialogs, []);
  await context.close();
});

test('Android: Save asks for a place, then offers to share a copy', async () => {
  const { page, context, errors } = await open(baseData({ entries: [spend('Milk', daysAgo(1))] }), { stub: android, arg: { status: 'saved', name: 'expense-backup (1).json', onDevice: true } });
  await settings(page);
  await page.click('[data-export]');
  await page.waitForSelector('#sheet:not([hidden])');
  assert.match(await page.innerText('#sheet'), /expense-backup \(1\)\.json[\s\S]*only on this phone/);
  await page.click('[data-sharecopy]');
  await page.waitForSelector('#sheet', { state: 'hidden' });
  const calls = await page.evaluate(() => window.__calls);
  assert.deepEqual(calls.map(c => c[0]), ['write', 'save', 'write', 'share']);
  assert.equal(calls[1][1], calls[0][1]);
  assert.equal((await log(page)).how, 'shared');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Android: cancelled and failed saves are not counted as backups; Drive is not called "this phone"', async () => {
  for (const [result, dialog] of [[{ status: 'cancelled' }, null], [{ error: 'disk full' }, /Could not save the backup: disk full/]]) {
    const { page, context, dialogs } = await open(baseData(), { stub: android, arg: result });
    await settings(page);
    await page.click('[data-export]');
    await page.waitForTimeout(100);
    assert.equal(await log(page), null);
    assert.equal(await page.isVisible('#sheet'), false);
    if (dialog) assert.match(dialogs[0], dialog); else assert.deepEqual(dialogs, []);
    await context.close();
  }
  const { page, context } = await open(baseData(), { stub: android, arg: { status: 'saved', onDevice: false } });
  await settings(page);
  await page.click('[data-export]');
  await page.waitForSelector('#sheet:not([hidden])');
  assert.doesNotMatch(await page.innerText('#sheet'), /only on this phone/);
  assert.equal((await log(page)).how, 'shared');
  await context.close();
});

test('Restore shows the file next to the current data, and Cancel changes nothing', async () => {
  const kept = spend('Milk', daysAgo(20));
  const { page, context, errors } = await open(baseData({ entries: [kept, spend('Bread', daysAgo(2), { date: '2026-01-09' })] }));
  const file = { ...baseData({ entries: [kept] }), exportedAt: daysAgo(12) };
  await importFile(page, file, { confirm: false });
  const text = await page.innerText('#sheet');
  assert.match(text, /Entries\s+1\s+2/);
  assert.match(text, /Latest entry\s+5 Jan 2026\s+9 Jan 2026/);
  assert.match(text, /This backup is 12 days old\. 1 entry on this \w+ is not in it/);
  await page.click('#sheet [data-close]');
  assert.equal(await page.evaluate(() => db.entries.length), 2);
  await importFile(page, file);
  assert.equal(await page.evaluate(() => db.entries.length), 1);
  assert.match(await page.innerText('#backup-card'), /Last backup: 12 days ago/, 'the restored file counts as the last backup');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Restore: a hostile date or file is shown as text, and no space means no change', async () => {
  const { page, context, errors, dialogs } = await open(baseData({ entries: [spend('Milk', daysAgo(1))] }));
  await importFile(page, { ...baseData(), exportedAt: '<img src=x>', updatedAt: { a: 1 } }, { confirm: false });
  assert.match(await page.innerText('#sheet'), /Date\s+Unknown/);
  assert.equal(await page.locator('#sheet img').count(), 0);
  await page.evaluate(k => {
    const real = Storage.prototype.setItem; let first = true;
    Storage.prototype.setItem = function (key, v) { if (key === k && first) { first = false; throw new Error('QuotaExceededError'); } return real.call(this, key, v); };
  }, STORE_KEY);
  await page.click('#sheet [data-dorestore]');
  assert.match(dialogs.at(-1), /not enough space/);
  assert.equal(await page.evaluate(k => JSON.parse(localStorage.getItem(k)).entries.length, STORE_KEY), 1);
  assert.equal(await page.evaluate(() => SafetyCopies.all().length), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the reminder comes at 30 days, only with something new, and Later hides it for a week', async () => {
  const shown = async (entries, last) => {
    const { page, context } = await open(baseData({ entries }), { last });
    const text = await page.locator('#backup-reminder').count() ? await page.innerText('#backup-reminder') : '';
    await context.close();
    return text;
  };
  const old = spend('Old', daysAgo(40)), recent = spend('New', daysAgo(1));
  assert.match(await shown([old, recent], { at: daysAgo(30), how: 'saved' }), /30 days ago\. 1 entry is not in it/);
  assert.equal(await shown([old, recent], { at: daysAgo(29), how: 'saved' }), '');
  assert.equal(await shown([old], { at: daysAgo(35), how: 'saved' }), '', 'nothing new to back up');
  assert.match(await shown([old, recent]), /There is no backup yet\. 2 entries would be lost/);
  assert.equal(await shown([recent]), '', 'a new user is not asked at once');
  assert.equal(await shown([old, recent], { at: daysAgo(40), how: 'saved', later: daysAgo(6) }), '');
  assert.notEqual(await shown([old, recent], { at: daysAgo(40), how: 'saved', later: daysAgo(7) }), '');

  const { page, context } = await open(baseData({ entries: [old, recent] }), { last: { at: daysAgo(40), how: 'saved' } });
  await page.click('[data-backuplater]');
  assert.equal(await page.locator('#backup-reminder').count(), 0);
  assert.equal(new Date((await log(page)).at).toDateString(), new Date(daysAgo(40)).toDateString(), 'Later does not count as a backup');
  await context.close();
});
