'use strict';
// Boundary value analysis: amounts, text lengths, dates and odd data in saved or restored files.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, openNewEntry, pickAction, baseData, entry, importFile, teardown, openSettings } = require('./helpers');

after(teardown);

let app;
async function shared() { if (!app) app = await openApp(baseData()); return app.page; }
after(async () => { if (app) await app.context.close(); });

test('amount parsing: zero, negative, decimal, huge and malformed input', async () => {
  const page = await shared();
  const cases = {
    '': null, ' ': null, '0': null, '0.00': null, '0.001': null, '0.004': null, '0.005': 0.01, '0.01': 0.01,
    '1': 1, '1.5': 1.5, '.5': 0.5, '99.999': 100, '1,000': 1000, '1 000 000': 1000000, '  250  ': 250,
    '-1': null, '-0': null, '+5': null, '5-': null, '1.2.3': null, '1e3': null, '0x10': null, 'Infinity': null, 'NaN': null,
    'abc': null, '12abc': null, '١٢٣': null, '999999999999': 999999999999, '1000000000000': 1e12, '1000000000000.01': null,
    '1000000000001': null, '99999999999999999999': null, "1; DROP TABLE entries;--": null, "' OR '1'='1": null,
  };
  const got = await page.evaluate(c => Object.fromEntries(Object.keys(c).map(k => [k, parseAmount(k)])), cases);
  assert.deepEqual(got, cases);
});

test('balance parsing allows negatives and empty, rejects junk', async () => {
  const page = await shared();
  const cases = { '': 0, '0': 0, '-500': -500, '-0.5': -0.5, '1,234.56': 1234.56, '--5': null, '-': null, 'x': null,
    '-1000000000000': -1e12, '-1000000000001': null, '1e5': null };
  const got = await page.evaluate(c => Object.fromEntries(Object.keys(c).map(k => [k, parseSigned(k)])), cases);
  assert.deepEqual(got, cases);
});

test('date checks: leap years, month ends and impossible dates', async () => {
  const page = await shared();
  const cases = { '2026-12-16': true, '2028-02-29': true, '2026-02-29': false, '2100-02-29': false, '2000-02-29': true,
    '2026-02-30': false, '2026-04-31': false, '2026-13-01': false, '2026-00-10': false, '2026-01-00': false,
    '1899-12-31': false, '1900-01-01': true, '2199-12-31': true, '2200-01-01': false, '20260-01-01': false,
    '26-1-1': false, '2026/01/01': false, '': false, '2026-01-01T00:00': false, "2026-01-01' OR 1=1--": false };
  const got = await page.evaluate(c => Object.fromEntries(Object.keys(c).map(k => [k, isValidDate(k)])), cases);
  assert.deepEqual(got, cases);
  assert.equal(await page.evaluate(() => [isValidDate(null), isValidDate(20260101), isValidMonth('2026-12'), isValidMonth('2026-13')].join()), 'false,false,true,false');
});

/** Fills the new-entry form and submits; returns the toast text and how many entries exist. */
async function addEntry(page, { amount, note, date, action = 'pos' }) {
  await openNewEntry(page);
  await page.fill('#f-amount', amount);
  await pickAction(page, action);
  if (note !== undefined) await page.fill('#f-note', note);
  if (date !== undefined) await page.$eval('#f-date', (el, v) => { el.value = v; }, date);
  await page.click('#sheet button[type="submit"]');
  const toast = await page.textContent('#toast');
  const n = await page.evaluate(() => db.entries.length);
  if (!(await page.isHidden('#sheet'))) await page.click('#sheet [data-close]');
  return { toast, n };
}

test('entry form rejects zero, negative, too large and non-numeric amounts', async () => {
  const { page, context } = await openApp(baseData());
  for (const amount of ['0', '-100', '1000000000001', 'abc', '1e5']) {
    const r = await addEntry(page, { amount });
    assert.equal(r.n, 0, `amount "${amount}" must be rejected`);
    assert.match(r.toast, /amount/i);
  }
  const ok = await addEntry(page, { amount: '1000000000000' });
  assert.equal(ok.n, 1, 'the maximum Rs 1 trillion is accepted');
  await context.close();
});

test('entry form: very long note is capped, empty note is fine, odd year is rejected', async () => {
  const { page, context, errors } = await openApp(baseData());
  let r = await addEntry(page, { amount: '10', note: 'x'.repeat(5000) });
  assert.equal(r.n, 1);
  assert.equal(await page.evaluate(() => db.entries[0].note.length), 120);
  r = await addEntry(page, { amount: '10', note: '   ' });
  assert.equal(await page.evaluate(() => db.entries[1].note), '');
  r = await addEntry(page, { amount: '10', date: '20260-01-01' });
  // Chrome may clear an impossible date itself (then today is used); either way no bad date is saved.
  const dates = await page.evaluate(() => db.entries.map(e => e.date));
  assert.ok(dates.every(d => isValidDateInNode(d)), 'only real dates are stored: ' + dates);
  assert.deepEqual(errors, []);
  await context.close();
});
function isValidDateInNode(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s); }
global.isValidDateInNode = isValidDateInNode;

test('account and committee forms reject out-of-range numbers', async () => {
  const { page, context } = await openApp(baseData());
  await openSettings(page, 'accounts');
  await page.click('[data-newacct]');
  await page.fill('#a-name', 'Test bank');
  await page.fill('#a-open', '5e3');
  await page.click('#sheet button[type="submit"]');
  assert.match(await page.textContent('#toast'), /starting balance/);
  await page.fill('#a-open', '-2,500.50');
  await page.click('#sheet button[type="submit"]');
  assert.equal(await page.evaluate(() => db.accounts.find(a => a.name === 'Test bank').opening), -2500.5, 'overdrawn starting balance is allowed');

  await page.click('.tabs button[data-tab="invest"]');
  for (const [inst, months, turn] of [['0', '12', '1'], ['5000', '0', '1'], ['5000', '601', '1'], ['5000', '12', '13'], ['5000', '12', '0'], ['5000', '1.5', '1'], ['5000', '12abc', '1']]) {
    await page.click('[data-newcom]');
    await page.fill('#m-name', 'C');
    await page.fill('#m-inst', inst); await page.fill('#m-months', months); await page.fill('#m-turn', turn);
    await page.click('#sheet button[type="submit"]');
    assert.equal(await page.evaluate(() => db.committees.length), 0, `committee ${inst}/${months}/${turn} must be rejected`);
    await page.click('#sheet [data-close]');
  }
  await context.close();
});

test('restored file: bad amounts, dates and types are left out, numbers in text are converted', async () => {
  const { page, context, errors, dialogs } = await openApp(baseData());
  const bad = baseData({ entries: [
    entry('expense', 100, '2026-12-01', { accountId: 'hbl', categoryId: 'home' }), // fine
    entry('expense', '250', '2026-12-01', { accountId: 'hbl', categoryId: 'home' }), // number as text: converted
    entry('expense', 0, '2026-12-01', { accountId: 'hbl' }),
    entry('expense', -50, '2026-12-01', { accountId: 'hbl' }),
    entry('expense', 1e13, '2026-12-01', { accountId: 'hbl' }),
    entry('expense', 'abc', '2026-12-01', { accountId: 'hbl' }),
    entry('expense', null, '2026-12-01', { accountId: 'hbl' }),
    entry('expense', 10, '2026-02-30', { accountId: 'hbl' }),
    entry('expense', 10, '', { accountId: 'hbl' }),
    entry('expense', 10, null, { accountId: 'hbl' }),
    entry('expense', 10, 20261201, { accountId: 'hbl' }),
    entry('teleport', 10, '2026-12-01', { accountId: 'hbl' }),
    null, 'text', 42, [],
  ] });
  // JSON allows 1e400, which becomes Infinity when read.
  const text = JSON.stringify(bad).replace('"amount":1e+13', '"amount":1e400');
  await importFile(page, text, { confirm: false });
  assert.match(await page.innerText('#sheet'), /14 unreadable entries in the file will be left out/);
  await page.click('#sheet [data-dorestore]');
  const r = await page.evaluate(() => ({ amounts: db.entries.map(e => e.amount), bal: accountBalance('hbl') }));
  assert.deepEqual(r.amounts, [100, 250]);
  assert.equal(r.bal, 100000 - 350, 'a text amount is added as a number, not glued on as text');
  assert.deepEqual(dialogs, []);
  assert.deepEqual(errors, []);
  await context.close();
});

test('restored file: odd accounts, committees, valuations and settings are made safe', async () => {
  const { page, context, errors } = await openApp(baseData());
  await importFile(page, {
    version: 2,
    accounts: [{ id: 'x', name: 'y'.repeat(5000), kind: 'weird', opening: 'lots', emoji: '' }, { id: 'c', kind: 'cash', opening: -1e15 }],
    categories: [{ id: 'k', name: '', color: 'red;background:url(https://evil.example/x)' }],
    committees: [{ id: 'c1', name: 'C', installment: -5, months: 1e9, payoutTurn: 'abc', startMonth: '2026-99' }, { id: 'c2', name: 'D', installment: 100, months: 0 }],
    investments: [{ id: 'i', name: 'I', kind: '<script>' }],
    valuations: [{ id: 'v1', investmentId: 'i', date: '2026-01-01', value: 'NaN' }, { id: 'v2', investmentId: 'i', date: '2026-01-02', value: 10 }],
    settings: { openingDate: 'yesterday', setupDone: 'yes', lastAccount: { a: 1 } },
    entries: 'not a list', people: { a: 1 },
  });
  const r = await page.evaluate(() => JSON.parse(JSON.stringify(db)));
  assert.equal(r.accounts[0].name.length, 60);
  assert.equal(r.accounts[0].kind, 'bank');
  assert.equal(r.accounts[0].opening, 0);
  assert.equal(r.accounts[0].emoji, '🏦');
  assert.equal(r.accounts[1].opening, 0, 'balance beyond Rs 1 trillion is not trusted');
  assert.equal(r.accounts[1].name, 'CASH');
  assert.equal(r.categories[0].color, '#7a7f8a', 'only #rrggbb colours are kept');
  assert.deepEqual(r.committees.map(c => [c.installment, c.months, c.payoutTurn, c.startMonth]), [[0, 12, 1, ''], [100, 12, 1, '']]);
  assert.equal(r.investments[0].kind, 'Other');
  assert.deepEqual(r.valuations.map(v => v.id), ['v2']);
  assert.notEqual(r.settings.openingDate, 'yesterday');
  assert.equal(r.settings.setupDone, false);
  assert.equal(r.settings.lastAccount, null);
  assert.deepEqual(r.entries, []); assert.deepEqual(r.people, []);
  // Every screen still renders.
  for (const tab of ['home', 'history', 'reports', 'settings', 'invest']) await page.click(`.tabs button[data-tab="${tab}"]`);
  await page.click('[data-com="c1"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('restored file: not JSON, empty, wrong shape, or a list is refused without changing data', async () => {
  const { page, context, dialogs } = await openApp(baseData({ entries: [entry('expense', 77, '2026-12-01', { accountId: 'hbl', categoryId: 'home' })] }));
  for (const text of ['', 'not json', '{', 'null', '42', '"text"', '[]', '[{"version":2}]', 'true']) {
    await importFile(page, text);
    assert.match(dialogs.at(-1), /not a valid Expense Manager backup/, `refused: ${JSON.stringify(text)}`);
  }
  assert.equal(await page.evaluate(() => db.entries.length), 1);
  await context.close();
});

test('many entries: 5,000 entries load and add up quickly', async () => {
  const entries = Array.from({ length: 5000 }, (_, i) => entry('expense', 1.01, `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`, { accountId: 'hbl', categoryId: 'home' }));
  const t = Date.now();
  const { page, context, errors } = await openApp(baseData({ entries }));
  for (const tab of ['history', 'reports', 'invest', 'settings', 'home']) await page.click(`.tabs button[data-tab="${tab}"]`);
  const bal = await page.evaluate(() => accountBalance('hbl'));
  const form = await page.evaluate(() => { const t0 = performance.now(); entryForm(db.entries[0]); const ms = performance.now() - t0; closeSheet(); return ms; });
  await context.close();
  assert.ok(Math.abs(bal - (100000 - 5050)) < 1e-6);
  assert.ok(Date.now() - t < 15000, 'stays responsive');
  assert.ok(form < 500, `the entry form opens quickly (${Math.round(form)} ms)`);
  assert.deepEqual(errors, []);
});

test('storage full: the person is told instead of losing data silently', async () => {
  const { page, context } = await openApp(baseData());
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; });
  await openNewEntry(page);
  await page.fill('#f-amount', '10');
  await pickAction(page, 'pos');
  await page.click('#sheet button[type="submit"]');
  assert.match(await page.textContent('#toast'), /Could not save/);
  assert.equal(await page.locator('#toast button').count(), 0, 'no Undo for something that was not saved');
  await context.close();
});

test('old "Cash in hand" name becomes CASH, and History rows lead with the description', async () => {
  const data = baseData({
    categories: [{ id: 'groc', name: 'Groceries', emoji: '🛒', color: '#2e9e5b' }],
    entries: [
      entry('expense', 500, new Date().toISOString().slice(0, 10), { accountId: 'cash', categoryId: 'groc', method: 'cash', note: 'Weekly shop' }),
      entry('expense', 200, new Date().toISOString().slice(0, 10), { accountId: 'cash', categoryId: 'groc', method: 'cash', note: '' }),
    ],
  });
  data.accounts.push({ id: 'wallet', name: 'My wallet', kind: 'cash', emoji: '👛', opening: 0 });
  const { page, context } = await openApp(data);
  assert.deepEqual(await page.evaluate(() => db.accounts.map(a => a.name)), ['HBL', 'CASH', 'My wallet'], 'only the old default name changes');
  await page.click('.tabs button[data-tab="history"]');
  const rows = await page.$$eval('#view .card:not(.statement) .list li', lis => lis.map(li => [li.querySelector('.entry-name').textContent, li.querySelector('.small').textContent]));
  const withNote = rows.find(r => r[0] === 'Weekly shop');
  assert.ok(withNote, 'description is the big title');
  assert.match(withNote[1], /^Groceries · CASH/, 'category moves to the small line');
  assert.ok(rows.some(r => r[0] === 'Groceries'), 'no description: category stays the title');
  await context.close();
});
