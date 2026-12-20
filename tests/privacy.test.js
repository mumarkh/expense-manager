'use strict';
// Balances on Home start hidden; each has its own eye button, the top bar eye shows or hides them all,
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

test('balances are hidden until their eye is tapped', async () => {
  const { page, context, errors } = await openApp(data());
  const text = () => page.innerText('.money-card');
  assert.doesNotMatch(await text(), /Rs 130,000|Rs 125,000|Rs 5,000/);
  assert.equal(await page.isVisible('#eye-all'), true);

  await page.click('[data-reveal="total"]');
  assert.match(await text(), /Rs 130,000/);
  assert.doesNotMatch(await text(), /Rs 125,000/, 'other amounts stay hidden');

  await page.click('[data-reveal="total"]');
  assert.doesNotMatch(await text(), /Rs 130,000/, 'tapping again hides it');

  await page.click('#eye-all');
  for (const v of ['130,000', '125,000', '5,000']) assert.match(await text(), new RegExp('Rs ' + v));
  await page.click('#eye-all');
  assert.doesNotMatch(await text(), /Rs 130,000|Rs 125,000/);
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

  // The eye inside a bank row reveals that amount without opening the account.
  await page.click('[data-reveal="acc:hbl"]');
  assert.match(await page.innerText('#view'), /Rs 100,000/);
  assert.equal(await page.$eval('.tabs button.active', b => b.dataset.tab), 'home');

  await page.click('[data-accview="mcb"]');
  assert.equal(await page.$eval('.tabs button.active', b => b.dataset.tab), 'history');
  assert.equal(await page.textContent('#title'), 'History');
  await context.close();
  assert.deepEqual(errors, []);
});
