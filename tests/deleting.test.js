'use strict';
// Deleting: the typed confirmation, the 30-day "Recently deleted" list, and bringing things back.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, teardown, baseData, entry, importFile, STORE_KEY } = require('./helpers');
after(teardown);

const COPIES = STORE_KEY + '-deleted';
const daysAgo = n => new Date(Date.now() - n * 864e5).toISOString();
const stored = page => page.evaluate(k => JSON.parse(localStorage.getItem(k)), STORE_KEY);
const copies = page => page.evaluate(k => JSON.parse(localStorage.getItem(k) || '[]'), COPIES);
const settings = page => page.click('.tabs button[data-tab="settings"]');
const openTrash = async page => { await settings(page); await page.click('[data-trash]'); };
const restore = (page, name) => page.click(`#sheet button[aria-label="Restore ${name}"]`);
const wipe = async page => { await settings(page); await page.click('[data-wipe]'); await page.fill('#d-word', 'DELETE'); await page.click('#sheet [type="submit"]'); };
const spend = (note, more = {}) => entry('expense', 700, '2026-02-03', { action: 'pos', method: 'pos', accountId: 'hbl', categoryId: 'groceries', note, ...more });

test('a deleted entry stops counting, survives a reload and can be restored unchanged', async () => {
  const e = spend('Milk');
  const { page, errors, dialogs } = await openApp(baseData({ entries: [e] }));
  await page.evaluate(id => entryForm(db.entries.find(x => x.id === id)), e.id);
  await page.click('#sheet [data-del]');
  assert.match(dialogs[0], /30 days/);
  assert.equal(await page.evaluate(() => accountBalance('hbl')), 100000);
  const before = (await stored(page)).trash[0].item;
  await page.reload();
  await openTrash(page);
  assert.match(await page.textContent('#sheet'), /Milk.*Rs 700.*30 days left/s);
  await restore(page, 'Milk');
  const d = await stored(page);
  assert.deepEqual(d.entries, [before]);
  assert.deepEqual(d.trash, []);
  assert.equal(await page.evaluate(() => accountBalance('hbl')), 99300);
  assert.deepEqual(errors, []);
});

test('saying no keeps the entry', async () => {
  const e = spend('Milk');
  const { page } = await openApp(baseData({ entries: [e] }), { autoAccept: false });
  await page.evaluate(id => entryForm(db.entries.find(x => x.id === id)), e.id);
  await page.click('#sheet [data-del]');
  assert.equal(await page.evaluate(() => db.entries.length + ':' + db.trash.length), '1:0');
});

test('restoring a category moves its expenses back, but not ones that were already in Other', async () => {
  const a = spend('Milk'), b = spend('Misc', { categoryId: 'other' });
  const { page } = await openApp(baseData({ entries: [a, b] }));
  await page.evaluate(() => categoryForm(db.categories.find(c => c.id === 'groceries')));
  await page.click('#sheet [data-delcat]');
  assert.deepEqual((await stored(page)).entries.map(e => e.categoryId), ['other', 'other']);
  await openTrash(page);
  await restore(page, 'Groceries');
  assert.deepEqual((await stored(page)).entries.map(e => e.categoryId), ['groceries', 'other']);
});

test('an entry restored after its category was deleted lands in Other, and follows the category back', async () => {
  const { page } = await openApp(baseData({ entries: [spend('Milk')] }));
  const seen = await page.evaluate(() => {
    const e = db.entries[0];
    moveToTrash('entry', e);
    moveToTrash('category', db.categories.find(c => c.id === 'groceries'), { moved: [] });
    restoreFromTrash(db.trash.find(t => t.kind === 'entry'));
    const first = db.entries[0].categoryId;
    restoreFromTrash(db.trash[0]);
    return [first, db.entries[0].categoryId, db.trash.length];
  });
  assert.deepEqual(seen, ['other', 'groceries', 0]);
});

test('restoring an entry also brings back its deleted account and person', async () => {
  const { page } = await openApp(baseData({ people: [{ id: 'ali', name: 'Ali' }],
    entries: [entry('lend', 500, '2026-02-03', { action: 'lend', accountId: 'hbl', personId: 'ali', note: 'Loan' })] }));
  await page.evaluate(() => { moveToTrash('entry', db.entries[0]); moveToTrash('account', db.accounts[0]); moveToTrash('person', db.people[0]); persist(); });
  await openTrash(page);
  await restore(page, 'Loan');
  const d = await stored(page);
  assert.deepEqual(d.accounts.map(a => a.id), ['hbl', 'cash']);
  assert.equal(d.people[0].name, 'Ali');
  assert.equal(d.entries.length, 1);
  assert.equal(d.trash.length, 0);
});

test('an entry whose account is gone for good is not restored', async () => {
  const { page } = await openApp(baseData({ trash: [{ kind: 'entry', deletedAt: daysAgo(1), item: spend('Milk', { accountId: 'gone' }) }] }));
  await openTrash(page);
  await restore(page, 'Milk');
  assert.match(await page.textContent('#toast'), /Cannot restore/);
  assert.equal(await page.evaluate(() => db.entries.length + ':' + db.trash.length), '0:1');
});

test('an investment comes back with its values', async () => {
  const { page } = await openApp(baseData({ investments: [{ id: 'mf', name: 'Fund', kind: 'Other' }], valuations: [{ id: 'v1', investmentId: 'mf', date: '2026-02-01', value: 900 }] }));
  await page.evaluate(() => investmentForm(db.investments[0]));
  await page.click('#sheet [data-delinv]');
  assert.equal((await stored(page)).valuations.length, 0);
  await page.reload();
  await openTrash(page);
  await restore(page, 'Fund');
  const d = await stored(page);
  assert.equal(d.investments.length, 1);
  assert.equal(d.valuations[0].value, 900);
});

test('items and full copies are dropped after 30 days, not before', async () => {
  const { page } = await openApp(baseData({ trash: [
    { kind: 'entry', deletedAt: daysAgo(29.5), item: spend('Kept') }, { kind: 'entry', deletedAt: daysAgo(30.1), item: spend('Expired') }] }), {
    beforeLoad: p => p.addInitScript(([k, v]) => { if (!sessionStorage.getItem('c')) { localStorage.setItem(k, v); sessionStorage.setItem('c', '1'); } },
      [COPIES, JSON.stringify([{ deletedAt: daysAgo(31), reason: 'wipe', data: baseData() }])]) });
  assert.deepEqual(await copies(page), []);
  await openTrash(page);
  const text = await page.textContent('#sheet');
  assert.match(text, /Kept.*1 day left/s);
  assert.doesNotMatch(text, /Expired|All data/);
});

test('Delete all data needs DELETE typed exactly', async () => {
  const { page } = await openApp(baseData({ entries: [spend('Milk')] }));
  await settings(page);
  await page.click('[data-wipe]');
  for (const word of ['', 'delete', 'DELET', 'DELETE ALL']) {
    await page.fill('#d-word', word);
    assert.equal(await page.isDisabled('#sheet [type="submit"]'), true, word);
    await page.press('#d-word', 'Enter');
  }
  assert.equal((await stored(page) || { entries: [1] }).entries.length, 1);
  await page.click('#sheet [data-close]');
  assert.equal(await page.isHidden('#sheet'), true);
});

test('all data can be brought back after deleting it, and what was added since is kept', async () => {
  const { page, errors } = await openApp(baseData({ entries: [spend('Milk'), spend('Bread')] }));
  await wipe(page);
  assert.equal((await stored(page)).entries.length, 0);
  assert.match(await page.textContent('#sheet'), /Welcome/);
  await page.reload();
  await page.evaluate(() => { db.settings.setupDone = db.settings.welcomeSeen = true; db.entries.push({ id: 'new', type: 'income', amount: 5, date: '2026-03-01', accountId: 'cash', note: 'New' }); persist(); document.querySelector('#welcome')?.remove(); if (!document.querySelector('#sheet').hidden) closeSheet(); });
  await openTrash(page);
  await restore(page, 'All data');
  assert.deepEqual((await stored(page)).entries.map(e => e.note), ['Milk', 'Bread']);
  const left = await copies(page);
  assert.equal(left.length, 1);
  assert.equal(left[0].data.entries[0].note, 'New');
  assert.deepEqual(errors, []);
});

test('nothing is deleted when there is no room for a copy, unless a backup file was saved', async () => {
  const { page } = await openApp(baseData({ entries: [spend('Milk')] }));
  await page.evaluate(k => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, v) { if (key === k) throw new Error('QuotaExceededError'); return real.call(this, key, v); };
  }, COPIES);
  await wipe(page);
  assert.match(await page.textContent('#d-problem'), /Nothing was deleted/);
  assert.equal(await page.evaluate(() => db.entries.length), 1);
  await page.evaluate(() => { delete window.showSaveFilePicker; }); // download, as phones do
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-savefile]')]);
  assert.match(download.suggestedFilename(), /expense-backup/);
  await page.waitForFunction(() => /✓/.test(document.querySelector('[data-savefile]').textContent));
  await page.click('#sheet [type="submit"]');
  assert.equal(await page.evaluate(() => db.entries.length), 0);
});

test('restoring a backup file keeps a copy of the data it replaces', async () => {
  const { page } = await openApp(baseData({ entries: [spend('Milk')] }));
  await importFile(page, baseData());
  assert.equal((await stored(page)).entries.length, 0);
  await openTrash(page);
  await restore(page, 'Data before a restore');
  assert.equal((await stored(page)).entries[0].note, 'Milk');
});

test('Delete for good empties the list only after typing DELETE', async () => {
  const { page } = await openApp(baseData({ trash: [{ kind: 'entry', deletedAt: daysAgo(1), item: spend('Milk') }] }));
  await openTrash(page);
  await page.click('#sheet [data-empty]');
  assert.equal(await page.isDisabled('#sheet [type="submit"]'), true);
  await page.fill('#d-word', 'DELETE');
  await page.click('#sheet [type="submit"]');
  assert.deepEqual((await stored(page)).trash, []);
});

test('deleted items in a backup file are checked and shown as plain text', async () => {
  const bad = '<img src=x onerror="window.hacked=1">';
  const { page, errors } = await openApp(baseData());
  await importFile(page, baseData({ trash: [
    { kind: 'entry', deletedAt: daysAgo(1), item: spend(bad, { extra: 1 }) }, { kind: 'person', deletedAt: daysAgo(1), item: { id: 'p', name: bad } },
    { kind: '__proto__', deletedAt: daysAgo(1), item: {} }, { kind: 'entry', item: null }, { kind: 'entry', deletedAt: daysAgo(1), item: { type: 'expense', amount: -5, date: 'x' } }, 7] }));
  await openTrash(page);
  assert.equal(await page.evaluate(() => db.trash.length), 2);
  assert.equal(await page.locator('#sheet img').count(), 0);
  assert.equal(await page.evaluate(() => window.hacked || db.trash[0].item.extra), undefined);
  assert.deepEqual(errors, []);
});

const bill = (more = {}) => ({ id: 'net', name: 'Internet', action: 'sendpay', amount: 3000, accountId: 'hbl', categoryId: 'utilities', every: 'month', day: 5, remind: 0, next: '2026-02-05', ...more });
const paid = { origin: 'recurring', recurringId: 'net', recurringDue: '2026-01-05' };

test('deleting a recurring payment makes it due again, and restoring it does not ask twice', async () => {
  const e = spend('Internet', paid);
  const { page } = await openApp(baseData({ entries: [e], recurring: [bill()] }));
  await page.evaluate(id => entryForm(db.entries.find(x => x.id === id)), e.id);
  await page.click('#sheet [data-del]');
  assert.equal((await stored(page)).recurring[0].next, '2026-01-05');
  await openTrash(page);
  await restore(page, 'Internet');
  assert.equal((await stored(page)).recurring[0].next, '2026-02-05');
});

test('a payment restored while its recurring item is also deleted still counts as paid', async () => {
  const { page } = await openApp(baseData({ entries: [spend('Paid', paid)], recurring: [bill()] }));
  const next = await page.evaluate(() => {
    const e = db.entries[0];
    moveToTrash('entry', e); undoSettled(e);
    moveToTrash('recurring', db.recurring[0]);
    restoreFromTrash(db.trash.find(t => t.kind === 'entry'));
    restoreFromTrash(db.trash[0]);
    return db.recurring[0].next;
  });
  assert.equal(next, '2026-02-05');
});

test('a deleted recurring item can be restored after a reload', async () => {
  const { page, errors } = await openApp(baseData({ recurring: [bill()] }));
  await page.evaluate(() => recurringForm(db.recurring[0]));
  await page.click('#sheet [data-del]');
  assert.equal((await stored(page)).recurring.length, 0);
  await page.reload();
  await openTrash(page);
  await restore(page, 'Internet');
  const d = await stored(page);
  assert.equal(d.recurring[0].next, '2026-02-05');
  assert.equal(d.recurring[0].categoryId, 'utilities');
  assert.deepEqual(errors, []);
});

test('restoring a category or a committee brings back its recurring items', async () => {
  const { page } = await openApp(baseData({ committees: [{ id: 'c', name: 'Office', installment: 1000, months: 12, payoutTurn: 5, startMonth: '2026-01' }],
    recurring: [bill(), bill({ id: 'com', name: 'Installment', action: 'cpay', categoryId: undefined, committeeId: 'c' })] }));
  await page.evaluate(() => categoryForm(db.categories.find(c => c.id === 'utilities')));
  await page.click('#sheet [data-delcat]');
  await page.evaluate(() => committeeForm(db.committees[0]));
  await page.click('#sheet [data-delcom]');
  assert.deepEqual((await stored(page)).recurring.map(r => r.categoryId), ['other']);
  await page.reload();
  await openTrash(page);
  await restore(page, 'Utility bills');
  await restore(page, 'Office');
  assert.deepEqual((await stored(page)).recurring.map(r => r.categoryId || r.committeeId), ['utilities', 'c']);
});
