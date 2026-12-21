'use strict';
// Balances start hidden; one eye (top bar, or next to the total) shows or hides them all,
// and bank accounts fold into one expandable row.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, teardown } = require('./helpers');

after(teardown);

const data = () => baseData({ accounts: [
  { id: 'hbl', name: 'HBL', kind: 'bank', emoji: '🏦', opening: 100000 },
  { id: 'mcb', name: 'MCB', kind: 'bank', emoji: '🏦', opening: 25000 },
  { id: 'cash', name: 'CASH', kind: 'cash', emoji: '💵', opening: 5000 },
] });

test('one eye shows or hides every balance', async () => {
  const { page, context, errors } = await openApp(data());
  const text = () => page.innerText('.money-card');
  assert.doesNotMatch(await text(), /Rs 130,000|Rs 125,000|Rs 5,000/);
  assert.equal(await page.isVisible('#eye-all'), true);
  assert.equal((await page.$$('#view [data-reveal]')).length, 1, 'only one eye, next to the total');

  await page.click('[data-reveal]');
  for (const v of ['130,000', '125,000', '5,000']) assert.match(await text(), new RegExp('Rs ' + v));
  await page.click('#eye-all');
  assert.doesNotMatch(await text(), /Rs 130,000|Rs 125,000|Rs 5,000/);

  // The choice holds across tabs: an account's closing balance in History follows it.
  await page.click('#eye-all');
  await page.click('[data-accview="cash"]');
  assert.match(await page.innerText('.statement'), /Closing balance[\s\S]*Rs 5,000/);
  await context.close();
  assert.deepEqual(errors, []);
});

test('bank accounts fold into one row that expands', async () => {
  const { page, context, errors } = await openApp(data());
  assert.equal(await page.$('[data-accview="hbl"]'), null, 'banks start folded');
  assert.ok(await page.$('[data-accview="cash"]'), 'cash stays visible');

  await page.click('[data-banks]');
  assert.ok(await page.$('[data-accview="hbl"]'));
  assert.ok(await page.$('[data-accview="mcb"]'));

  await page.click('[data-accview="mcb"]');
  assert.equal(await page.$eval('.tabs button.active', b => b.dataset.tab), 'history');
  assert.equal(await page.textContent('#title'), 'History');
  await context.close();
  assert.deepEqual(errors, []);
});

test('History statement: opening + in − out = closing, from the start date when it falls mid-month', async () => {
  const pad = n => String(n).padStart(2, '0'), now = new Date();
  const day = d => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(d)}`;
  const { entry } = require('./helpers');
  const d = baseData({ entries: [
    entry('income', 50000, day(16), { action: 'salary', source: 'salary', accountId: 'hbl' }),
    entry('expense', 8000, day(16), { action: 'pos', method: 'pos', accountId: 'hbl', categoryId: 'groceries' }),
    entry('lend', 2000, day(16), { accountId: 'hbl', personId: 'p1' }),
    entry('transfer', 10000, day(16), { action: 'atm', accountId: 'hbl', toAccountId: 'cash' }),
  ], people: [{ id: 'p1', name: 'Ali' }] });
  d.settings.openingDate = day(15);
  const { page, context, errors } = await openApp(d);
  await page.click('.tabs button[data-tab="history"]');
  await page.click('#eye-all');
  const all = (await page.innerText('.statement')).replace(/\s+/g, ' ');
  assert.match(all, new RegExp(`Opening balance starting balance on 15 \\w+ Rs 105,000`));
  assert.match(all, /\+ Money in Rs 50,000/);
  assert.match(all, /− Money out Rs 8,000 of it on expenses Rs 10,000/);
  assert.match(all, /Closing balance .*Rs 145,000/, 'ATM transfer cancels out across all accounts');

  await page.click('#view [data-histacc="hbl"]');
  const hbl = (await page.innerText('.statement')).replace(/\s+/g, ' ');
  assert.match(hbl, /Opening balance .* Rs 100,000/);
  assert.match(hbl, /Money out Rs 8,000 of it on expenses Rs 20,000/);
  assert.match(hbl, /Closing balance .*Rs 130,000/);
  await context.close();
  assert.deepEqual(errors, []);
});
