'use strict';
// Balances start hidden; one eye in the top bar shows or hides them all,
// and bank accounts fold into one expandable row.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, teardown, entry } = require('./helpers');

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

  await page.click('#eye-all');
  for (const v of ['130,000', '125,000', '5,000']) assert.match(await text(), new RegExp('Rs ' + v));
  await page.click('#eye-all');
  assert.doesNotMatch(await text(), /Rs 130,000|Rs 125,000|Rs 5,000/);

  // The choice holds across tabs: an account's closing balance in History follows it.
  await page.click('#eye-all');
  await page.click('[data-accview="cash"]');
  assert.match(await page.innerText('.statement'), /Closing, so far\s+Rs 5,000/);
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
  assert.match(all, /Opening, 15 \w+ Rs 105,000/);
  assert.match(all, /Money in \+Rs 50,000/);
  assert.match(all, /Money out −Rs 10,000/);
  assert.match(all, /Closing, .*Rs 145,000/, 'ATM transfer cancels out across all accounts');

  await page.click('#view [data-histacc="hbl"]');
  const hbl = (await page.innerText('.statement')).replace(/\s+/g, ' ');
  assert.match(hbl, /Opening, 15 \w+ Rs 100,000/);
  assert.match(hbl, /Money out −Rs 20,000/);
  assert.match(hbl, /Closing, .*Rs 130,000/);
  await context.close();
  assert.deepEqual(errors, []);
});

test('with the eye closed, the pages behind Savings and the cards hide their amounts too', async () => {
  const d = baseData({ people: [{ id: 'p', name: 'Ali' }, { id: 'q', name: 'Sara' }], committees: [{ id: 'c', name: 'Office', installment: 5000, months: 10, payoutTurn: 8, startMonth: '2026-01' }],
    investments: [{ id: 'i', name: 'Fund', kind: 'Mutual fund' }], valuations: [{ id: 'v', investmentId: 'i', date: '2026-01-05', value: 22000, createdAt: '2026-01-05T09:00:00Z' }],
    zakat: { date: '2026-02-08', count: { accounts: true, lent: true, committees: true, investments: true, gold: true, owed: true }, gold: 0, nisab: 50000, taken: 0 },
    entries: [entry('lend', 9000, '2026-01-02', { accountId: 'hbl', personId: 'p' }), entry('borrow', 7000, '2026-01-02', { accountId: 'hbl', personId: 'q' }),
      entry('committee_pay', 5000, '2026-01-03', { accountId: 'hbl', committeeId: 'c' }), entry('invest', 20000, '2026-01-04', { accountId: 'hbl', investmentId: 'i' })] });
  d.accounts.push({ id: 'cc', name: 'Visa', kind: 'bank', emoji: '💳', opening: -20000, card: { limit: 200000, billDay: 10, payDay: 30, remind: 3 } });
  const { page, context, errors } = await openApp(d);
  const sheet = () => page.innerText('#sheet');
  // The nisab is a public figure, so it stays.
  const amounts = async () => ((await sheet()).replace(/nisab of Rs 50,000|was Rs 503,529/, '').match(/Rs [\d,]+/g) || []).length;
  for (const open of ["personDetail('p')", "lenderDetail('q')", "committeeDetail('c')", "investmentDetail('i')", "cardDetail('cc')", 'zakatForm()', 'zakatSheet()']) {
    await page.evaluate(open);
    assert.equal(await amounts(), 0, open + ' hides');
    await page.click('#sheet [data-eye]');
    assert.ok(await amounts() > 0, open + ' shows');
    assert.equal(await page.getAttribute('#eye-all', 'aria-pressed'), 'true', 'it is the same eye as in the top bar');
    await page.click('#sheet [data-eye]');
    assert.equal(await amounts(), 0, open + ' hides again');
    await page.evaluate(() => closeSheet());
  }
  await page.evaluate("investmentDetail('i')");
  await page.fill('#v-amt', '25000'); await page.click('#sheet [data-eye]');
  assert.equal(await page.inputValue('#v-amt'), '25,000', 'what was typed stays');
  await page.evaluate(() => closeSheet());
  await page.evaluate(() => { toggleAmounts(false); showTab('invest'); });
  assert.doesNotMatch(await page.innerText('#view'), /Rs [\d]/, 'nothing on the Savings tab shows either');
  assert.deepEqual(errors, []);
  await context.close();
});
