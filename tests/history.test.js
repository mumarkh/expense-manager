'use strict';
// History: signs match the day totals, long names show in full, and the next arrow stops at the last month with anything in it.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown } = require('./helpers');

after(teardown);

const pad = n => String(n).padStart(2, '0'), now = new Date();
const day = (d, add = 0) => { const x = new Date(now.getFullYear(), now.getMonth() + add, d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
const open = async entries => {
  const app = await openApp(baseData({ entries, people: [{ id: 'p1', name: 'Ali' }],
    committees: [{ id: 'c1', name: 'Office', installment: 1000, months: 5, payoutTurn: 2, startMonth: day(1).slice(0, 7) }],
    investments: [{ id: 'i1', name: 'Gold', kind: 'Gold' }] }));
  await app.page.click('.tabs button[data-tab="history"]');
  return app;
};

test('every row is signed as it changed your money, and adds up to the day total', async () => {
  const { page, context, errors } = await open([
    entry('committee_pay', 1000, day(1), { action: 'cpay', accountId: 'hbl', committeeId: 'c1' }),
    entry('invest', 2000, day(1), { action: 'invest', accountId: 'hbl', investmentId: 'i1' }),
    entry('lend', 300, day(1), { action: 'lend', accountId: 'hbl', personId: 'p1' }),
    entry('repay', 50, day(1), { action: 'repay', accountId: 'hbl', personId: 'p1' }),
    entry('transfer', 700, day(1), { action: 'atm', method: 'atm', accountId: 'hbl', toAccountId: 'cash' }),
  ]);
  const rows = Object.fromEntries(await page.$$eval('#view .days li', els => els.map(e => [e.querySelector('.entry-name').textContent, e.querySelector('.amt').textContent])));
  assert.deepEqual(rows, { Office: '−Rs 1,000', Gold: '−Rs 2,000', 'Lent to Ali': '−Rs 300', 'Returned by Ali': '+Rs 50', 'ATM withdrawal': 'Rs 700' });
  assert.match(await page.innerText('#view .day-line'), /In Rs 50 · Out Rs 3,300/);
  assert.match(await page.innerText('#view .days'), /Committee installment · HBL/);

  // For one account, the withdrawal is money out of the bank and into the cash.
  await page.click('[data-histacc="cash"]');
  assert.match(await page.innerText('#view .days'), /\+Rs 700/);
  await context.close();
  assert.deepEqual(errors, []);
});

test('the next arrow stops at this month, unless something is recorded later', async () => {
  let { page, context } = await open([]);
  assert.equal(await page.isDisabled('[data-hist="1"]'), true);
  await page.click('[data-hist="-1"]');
  assert.equal(await page.isDisabled('[data-hist="1"]'), false, 'can come back');
  await page.click('[data-hist="1"]');
  assert.equal(await page.isDisabled('[data-hist="1"]'), true);
  await context.close();

  ({ page, context } = await open([entry('expense', 10, day(3, 1), { accountId: 'hbl', categoryId: 'home' })]));
  await page.click('[data-hist="1"]');
  assert.match(await page.innerText('#view .days'), /−Rs 10/);
  assert.equal(await page.isDisabled('[data-hist="1"]'), true);
  await context.close();
});

test('long names and very large amounts fit a small phone, and a chosen account stays in view', async () => {
  const d = baseData({ entries: [entry('expense', 999999999999, day(1), { accountId: 'hbl', categoryId: 'home', note: 'Averyveryverylongshopnamewithoutanyspacesinitatallreally' })] });
  for (let i = 0; i < 8; i++) d.accounts.push({ id: 'x' + i, name: 'Savings bank ' + i, kind: 'bank', emoji: '🏦', opening: 1 });
  const { page, context, errors } = await openApp(d);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.click('.tabs button[data-tab="history"]');
  await page.click('#eye-all');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling');
  await page.click('[data-histacc="x7"]');
  assert.ok(await page.$eval('.chip.active', c => { const b = c.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth; }));
  await context.close();
  assert.deepEqual(errors, []);
});
