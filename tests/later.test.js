'use strict';
// Undoing a feature must not lose what was saved with it: a version that does not know it keeps the data for later.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown, importFile, STORE_KEY } = require('./helpers');

after(teardown);

const future = () => baseData({
  accounts: [{ id: 'hbl', name: 'HBL', kind: 'bank', emoji: '🏦', opening: 100000, card: { limit: 5000, billDay: 5, payDay: 20, remind: 3 } }],
  entries: [entry('expense', 100, '2026-01-02', { accountId: 'hbl', categoryId: 'home' }), entry('future_kind', 700, '2026-01-03', { accountId: 'hbl', personId: 'p', note: 'keep me' })],
  budgets: { target: 5, limits: [] },
});
const saved = page => page.evaluate(key => { persist(); return JSON.parse(localStorage.getItem(key)); }, STORE_KEY);

test('data of a feature this version does not have is kept, does not count, and survives saving', async () => {
  const { page, context, errors } = await openApp(future());
  assert.equal(await page.evaluate(() => accountBalance('hbl')), 99900, 'only known entries count');
  const d = await saved(page);
  assert.equal(d.entries.length, 1);
  assert.equal(d.laterEntries[0].note, 'keep me');
  assert.deepEqual(d.budgets, { target: 5, limits: [] });
  assert.deepEqual(d.accounts[0].card, { limit: 5000, billDay: 5, payDay: 20, remind: 3 });
  await context.close();

  const again = await openApp(d); // a second start with the same version changes nothing
  assert.deepEqual((await saved(again.page)).laterEntries, d.laterEntries);
  // A version that knows the type gets the entry back.
  assert.deepEqual(await again.page.evaluate(x => { ENTRY_TYPES.push('future_kind'); const n = Store.normalize(x); return [n.entries.length, n.laterEntries]; }, d), [2, undefined]);
  assert.deepEqual([...errors, ...again.errors], []);
  await again.context.close();
});

test('kept data is cleaned: no odd names, code or endless size', async () => {
  const { page, context, errors } = await openApp(baseData());
  const text = JSON.stringify(baseData({ unknownPart: { a: 1 }, entries: [entry('future_kind', -5, '2026-01-01'), entry('Bad Kind', 5, '2026-01-01'), entry('future_kind', 5, '2026-01-01', { a: 'x'.repeat(5000), b: Array(20000).fill(1), 'bad key<': 1 })] }))
    .replace(/"a":"x/, '"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},"a":"x');
  await importFile(page, text);
  const d = await saved(page);
  assert.equal(d.unknownPart, undefined);
  assert.equal(d.laterEntries.length, 1);
  const [e] = d.laterEntries;
  assert.equal(e.a.length, 200);
  assert.ok(e.b.length <= 5000);
  assert.deepEqual(Object.keys(e), ['id', 'type', 'amount', 'date', 'note', 'createdAt', 'a', 'b']);
  assert.equal(await page.evaluate(() => ({}).polluted), undefined);
  assert.deepEqual(errors, []);
  await context.close();
});
