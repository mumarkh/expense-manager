'use strict';
// Money logic: balances, ATM withdrawals, savings, lending, committees, investments, periods, migration.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, openNewEntry, baseData, entry, teardown, STORE_KEY } = require('./helpers');

after(teardown);

/** Loads `data`, then runs `fn` inside the app and returns its result. */
async function inApp(data, fn, arg) {
  const { page, context, errors } = await openApp(data);
  try {
    const out = await page.evaluate(fn, arg);
    assert.deepEqual(errors, [], 'no page errors');
    return out;
  } finally { await context.close(); }
}

test('opening balances add up per account and in total', async () => {
  const r = await inApp(baseData(), () => ({ hbl: accountBalance('hbl'), cash: accountBalance('cash'), total: totalInAccounts() }));
  assert.deepEqual(r, { hbl: 100000, cash: 5000, total: 105000 });
});

test('salary, card spending and ATM withdrawal move the right balances', async () => {
  const d = baseData({ entries: [
    entry('income', 200000, '2026-12-01', { action: 'salary', source: 'salary', accountId: 'hbl' }),
    entry('expense', 1500.75, '2026-12-02', { action: 'pos', method: 'pos', accountId: 'hbl', categoryId: 'groceries' }),
    entry('transfer', 20000, '2026-12-03', { action: 'atm', method: 'atm', accountId: 'hbl', toAccountId: 'cash' }),
    entry('expense', 3000, '2026-12-04', { action: 'spend', method: 'cash', accountId: 'cash', categoryId: 'home' }),
  ] });
  const r = await inApp(d, () => {
    const f = flows(db.entries);
    return { hbl: accountBalance('hbl'), cash: accountBalance('cash'), total: totalInAccounts(), income: f.income, spent: f.spent, saved: f.saved, kept: f.kept };
  });
  assert.equal(r.hbl, 100000 + 200000 - 1500.75 - 20000);
  assert.equal(r.cash, 5000 + 20000 - 3000);
  assert.equal(r.total, 105000 + 200000 - 1500.75 - 3000, 'ATM withdrawal does not change the total');
  assert.equal(r.income, 200000);
  assert.equal(r.spent, 4500.75, 'ATM withdrawal is not spending');
  assert.equal(r.saved, 200000 - 4500.75);
  assert.equal(r.kept, r.saved);
});

test('moving money between own accounts is neither income nor spending', async () => {
  const d = baseData();
  d.accounts.push({ id: 'meezan', name: 'Meezan', kind: 'bank', emoji: '🏦', opening: 0 });
  d.entries = [entry('transfer', 30000, '2026-12-05', { action: 'move', method: 'own', accountId: 'hbl', toAccountId: 'meezan' })];
  const r = await inApp(d, () => ({ hbl: accountBalance('hbl'), mz: accountBalance('meezan'), total: totalInAccounts(), f: flows(db.entries) }));
  assert.equal(r.hbl, 70000); assert.equal(r.mz, 30000); assert.equal(r.total, 105000);
  assert.equal(r.f.income, 0); assert.equal(r.f.spent, 0); assert.equal(r.f.saved, 0);
});

test('lending: repayments are not income, write-offs reduce savings', async () => {
  const d = baseData({ people: [{ id: 'p1', name: 'Ali' }], entries: [
    entry('income', 100000, '2026-12-01', { source: 'salary', accountId: 'hbl' }),
    entry('lend', 10000, '2026-12-02', { accountId: 'hbl', personId: 'p1' }),
    entry('repay', 4000, '2026-12-10', { accountId: 'cash', personId: 'p1' }),
    entry('writeoff', 1000, '2026-12-11', { personId: 'p1' }),
  ] });
  const r = await inApp(d, () => ({ p: personSummary(db.people[0]), f: flows(db.entries), hbl: accountBalance('hbl'), cash: accountBalance('cash'), out: lendingOutstanding() }));
  assert.equal(r.p.outstanding, 5000);
  assert.equal(r.out, 5000);
  assert.equal(r.f.income, 100000, 'repayment is not income');
  assert.equal(r.f.saved, 99000, 'write-off counts against savings');
  assert.equal(r.f.lending, 5000);
  assert.equal(r.f.kept, 94000);
  assert.equal(r.hbl, 190000); assert.equal(r.cash, 9000);
});

test('committee: paid minus received, early payout goes negative, completion', async () => {
  const com = { id: 'c1', name: 'Office', installment: 10000, months: 10, payoutTurn: 2, startMonth: '2026-01' };
  const pays = n => Array.from({ length: n }, (_, i) => entry('committee_pay', 10000, `2026-${String(i + 1).padStart(2, '0')}-05`, { accountId: 'hbl', committeeId: 'c1' }));
  const early = await inApp(baseData({ committees: [com], entries: [...pays(3), entry('committee_receive', 100000, '2026-02-20', { accountId: 'hbl', committeeId: 'c1' })] }),
    () => { const s = committeeSummary(db.committees[0]); return { net: s.net, left: s.left, paidCount: s.paidCount, status: s.status, payoutMonth: s.payoutMonth, bal: accountBalance('hbl'), f: flows(db.entries) }; });
  assert.equal(early.net, -70000);
  assert.equal(early.paidCount, 3); assert.equal(early.left, 7);
  assert.equal(early.payoutMonth, '2026-02');
  assert.match(early.status, /still owe Rs 70,000/);
  assert.equal(early.bal, 100000 - 30000 + 100000);
  assert.equal(early.f.income, 0, 'payout is not income');
  assert.equal(early.f.committees, -70000);

  const done = await inApp(baseData({ committees: [com], entries: [...pays(10), entry('committee_receive', 100000, '2026-02-20', { accountId: 'hbl', committeeId: 'c1' })] }),
    () => committeeSummary(db.committees[0]));
  assert.equal(done.net, 0); assert.equal(done.left, 0); assert.equal(done.status, 'Completed');

  const saving = await inApp(baseData({ committees: [com], entries: pays(1) }), () => committeeSummary(db.committees[0]));
  assert.equal(saving.net, 10000); assert.match(saving.status, /Saving · payout due Feb 2026/);
});

test('investments: growing, stagnant and losing thresholds and cash-outs', async () => {
  const mk = (value, extra = []) => baseData({
    investments: [{ id: 'i1', name: 'Fund', kind: 'Mutual fund' }],
    entries: [entry('invest', 50000, '2026-03-01', { accountId: 'hbl', investmentId: 'i1' }), ...extra],
    valuations: value == null ? [] : [{ id: 'v1', investmentId: 'i1', date: '2026-06-01', value, createdAt: '2026-06-01T00:00:00Z' }],
  });
  const get = () => { const s = investmentSummary(db.investments[0]); return { invested: s.invested, current: s.current, gain: s.gain, ret: s.ret, status: s.status, worth: investmentsValue(), bal: accountBalance('hbl') }; };
  const none = await inApp(mk(null), get);
  assert.deepEqual({ ...none }, { invested: 50000, current: 50000, gain: 0, ret: 0, status: 'new', worth: 50000, bal: 50000 });
  assert.equal((await inApp(mk(55000), get)).status, 'growing');
  assert.equal((await inApp(mk(55000), get)).ret, 10);
  assert.equal((await inApp(mk(50500), get)).status, 'stagnant', '+1% exactly is stagnant');
  assert.equal((await inApp(mk(50501), get)).status, 'growing');
  assert.equal((await inApp(mk(49500), get)).status, 'stagnant', '-1% exactly is stagnant');
  assert.equal((await inApp(mk(45000), get)).status, 'losing');
  const out = await inApp(mk(60000, [entry('divest', 20000, '2026-07-01', { accountId: 'hbl', investmentId: 'i1' })]), get);
  assert.equal(out.invested, 30000); assert.equal(out.bal, 70000);
});

test('net worth adds accounts, money lent, committees and investments', async () => {
  const d = baseData({
    people: [{ id: 'p1', name: 'Ali' }], investments: [{ id: 'i1', name: 'Gold', kind: 'Gold' }],
    committees: [{ id: 'c1', name: 'C', installment: 5000, months: 12, payoutTurn: 12, startMonth: '2026-01' }],
    entries: [
      entry('lend', 10000, '2026-12-01', { accountId: 'hbl', personId: 'p1' }),
      entry('committee_pay', 5000, '2026-12-01', { accountId: 'hbl', committeeId: 'c1' }),
      entry('invest', 20000, '2026-12-01', { accountId: 'hbl', investmentId: 'i1' }),
    ],
    valuations: [{ id: 'v', investmentId: 'i1', date: '2026-12-10', value: 25000, createdAt: '2026-12-10T00:00:00Z' }],
  });
  const r = await inApp(d, () => totalInAccounts() + lendingOutstanding() + committeesNet() + investmentsValue());
  assert.equal(r, 105000 - 35000 + 10000 + 5000 + 25000);
});

test('categories are ranked by amount spent', async () => {
  const d = baseData({ entries: [
    entry('expense', 100, '2026-12-01', { accountId: 'hbl', categoryId: 'home' }),
    entry('expense', 900, '2026-12-01', { accountId: 'hbl', categoryId: 'groceries' }),
    entry('expense', 200, '2026-12-02', { accountId: 'hbl', categoryId: 'home' }),
  ] });
  const r = await inApp(d, () => byCategory(db.entries).map(x => [x.cat.id, x.amount]));
  assert.deepEqual(r, [['groceries', 900], ['home', 300]]);
});

test('week, month and year periods have the right edges', async () => {
  const r = await inApp(baseData(), () => {
    const iso = p => [isoDate(p.start), isoDate(p.end)];
    return {
      sunWeek: iso(periodRange('week', new Date(2026, 11, 20))), // Sunday
      monWeek: iso(periodRange('week', new Date(2026, 11, 14))), // Monday
      newYearWeek: iso(periodRange('week', new Date(2027, 0, 1))),
      feb: iso(periodRange('month', new Date(2028, 1, 29))),
      year: iso(periodRange('year', new Date(2026, 5, 15))),
      dec31in: inRange({ date: '2026-12-31' }, periodRange('month', new Date(2026, 11, 1))),
      jan1out: inRange({ date: '2027-01-01' }, periodRange('month', new Date(2026, 11, 1))),
      nextMonthFrom31: isoDate(shiftAnchor('month', new Date(2026, 0, 31), 1)),
    };
  });
  assert.deepEqual(r.sunWeek, ['2026-12-14', '2026-12-21']);
  assert.deepEqual(r.monWeek, ['2026-12-14', '2026-12-21']);
  assert.deepEqual(r.newYearWeek, ['2026-12-28', '2027-01-04']);
  assert.deepEqual(r.feb, ['2028-02-01', '2028-03-01']);
  assert.deepEqual(r.year, ['2026-01-01', '2027-01-01']);
  assert.equal(r.dec31in, true); assert.equal(r.jan1out, false);
  assert.equal(r.nextMonthFrom31, '2026-02-01', 'moving a month from the 31st does not skip February');
});

test('decimal amounts add up without visible rounding errors', async () => {
  const d = baseData({ entries: [0.1, 0.2, 0.3, 1999.99].map((a, i) => entry('expense', a, '2026-12-0' + (i + 1), { accountId: 'hbl', categoryId: 'home' })) });
  const r = await inApp(d, () => ({ bal: accountBalance('hbl'), shown: money(accountBalance('hbl')), spent: money(flows(db.entries).spent) }));
  assert.ok(Math.abs(r.bal - (100000 - 2000.59)) < 1e-6);
  assert.equal(r.shown, 'Rs 97,999');
  assert.equal(r.spent, 'Rs 2,001');
});

test('version 1 data is migrated to version 2 with the same balances', async () => {
  const v1 = {
    version: 1,
    settings: { openingBalance: 50000, openingSavings: 20000, openingDate: '2026-01-01', setupDone: true },
    accounts: [{ id: 'bank', name: 'Bank', emoji: '🏦', opening: 50000 }, { id: 'cash', name: 'Cash', emoji: '💵', opening: 1000 }],
    categories: [{ id: 'home', name: 'Home', emoji: '🏠', color: '#4f7cff' }],
    investments: [{ id: 'i1', name: 'Gold', kind: 'Gold' }],
    entries: [
      { id: 'a', type: 'income', amount: 100000, date: '2026-01-02', accountId: 'bank' },
      { id: 'b', type: 'expense', amount: 500, date: '2026-01-03', accountId: 'cash', categoryId: 'home' },
      { id: 'c', type: 'expense', amount: 2000, date: '2026-01-03', accountId: 'bank', categoryId: 'home' },
      { id: 'd', type: 'transfer', amount: 5000, date: '2026-01-04', fromAccountId: 'bank', toAccountId: 'cash' },
      { id: 'e', type: 'saving', amount: 30000, date: '2026-01-05', accountId: 'bank' },
      { id: 'f', type: 'withdraw', amount: 4000, date: '2026-01-06', accountId: 'bank' },
      { id: 'g', type: 'invest', amount: 10000, date: '2026-01-07', investmentId: 'i1' },
    ],
  };
  const { page, context, errors } = await openApp(v1);
  const r = await page.evaluate(key => ({
    stored: JSON.parse(localStorage.getItem(key)).version,
    bank: accountBalance('bank'), cash: accountBalance('cash'), savings: accountBalance('savings'),
    types: db.entries.map(e => e.type + ':' + (e.action || '')),
    f: flows(db.entries),
  }), STORE_KEY);
  await context.close();
  assert.deepEqual(errors, []);
  assert.equal(r.stored, 2, 'migrated data is saved');
  assert.equal(r.bank, 50000 + 100000 - 2000 - 5000 - 30000 + 4000);
  assert.equal(r.cash, 1000 - 500 + 5000);
  assert.equal(r.savings, 20000 + 30000 - 4000 - 10000);
  assert.deepEqual(r.types, ['income:otherin', 'expense:spend', 'expense:pos', 'transfer:atm', 'transfer:move', 'transfer:move', 'invest:invest']);
  assert.equal(r.f.spent, 2500);
  assert.equal(r.f.invested, 10000);
});

test('end to end: adding an expense and an ATM withdrawal through the screen', async () => {
  const { page, context, errors } = await openApp(baseData());
  // Card purchase of Rs 1,250.50 from HBL
  await openNewEntry(page);
  await page.fill('#f-amount', '1,250.50');
  await page.click('#sheet button[data-set="action"][data-v="pos"]');
  await page.click('#sheet button[data-set="categoryId"][data-v="groceries"]');
  await page.click('#sheet button[type="submit"]');
  // ATM withdrawal of Rs 10,000
  await openNewEntry(page);
  await page.fill('#f-amount', '10000');
  await page.click('#sheet button[data-set="action"][data-v="atm"]');
  await page.click('#sheet button[type="submit"]');
  const hidden = await page.innerText('#view');
  await page.click('#eye-all'); // balances start hidden
  const r = await page.evaluate(() => ({ hbl: accountBalance('hbl'), cash: accountBalance('cash'), n: db.entries.length, home: document.querySelector('#view').innerText }));
  await context.close();
  assert.doesNotMatch(hidden, /Rs 88,750/, 'balances are hidden until revealed');
  assert.deepEqual(errors, []);
  assert.equal(r.n, 2);
  assert.equal(r.hbl, 100000 - 1250.5 - 10000);
  assert.equal(r.cash, 15000);
  assert.match(r.home, /Rs 88,750/);
});

test('starting balances count as money available, so spending them is not overspending', async () => {
  const d = baseData({ entries: [
    entry('expense', 20000, '2026-01-05', { action: 'pos', method: 'pos', accountId: 'hbl', categoryId: 'groceries' }),
  ] });
  const r = await inApp(d, () => {
    const range = periodRange('month', new Date(2026, 0, 15));
    const f = flows(db.entries.filter(e => inRange(e, range)));
    const a = available(range, f);
    return { saved: f.saved, ...a, html: savedStat('Saved', f, a) };
  });
  assert.equal(r.saved, -20000, 'income minus spending is still shown honestly');
  assert.equal(r.start, 105000);
  assert.equal(r.left, 85000);
  assert.equal(r.over, false);
  assert.ok(!r.html.includes('neg'), 'not flagged red');
  assert.ok(r.html.includes('Used from earlier money'));
  assert.ok(r.html.includes('Rs 20,000') && !/[-−]\s*Rs/.test(r.html), 'shown without a minus sign');
});

test('next month starts with what was left, and overspending is only spending more than you had', async () => {
  const d = baseData({ entries: [
    entry('income', 50000, '2026-01-01', { source: 'salary', accountId: 'hbl' }),
    entry('expense', 30000, '2026-01-10', { action: 'pos', method: 'pos', accountId: 'hbl', categoryId: 'home' }),
    entry('transfer', 10000, '2026-01-11', { action: 'atm', method: 'atm', accountId: 'hbl', toAccountId: 'cash' }),
    entry('lend', 5000, '2026-01-12', { accountId: 'hbl', personId: 'p1' }),
    entry('expense', 200000, '2026-02-03', { action: 'pos', method: 'pos', accountId: 'hbl', categoryId: 'renovation' }),
  ], people: [{ id: 'p1', name: 'Ali' }] });
  const r = await inApp(d, () => {
    const range = periodRange('month', new Date(2026, 1, 15));
    const f = flows(db.entries.filter(e => inRange(e, range)));
    const a = available(range, f);
    return { ...a, html: savedStat('Saved', f, a), before: available(periodRange('month', new Date(2025, 11, 1)), flows([])).start };
  });
  assert.equal(r.start, 105000 + 50000 - 30000 - 5000, 'ATM moves cancel out, lending leaves the accounts');
  assert.equal(r.left, 120000 - 200000);
  assert.equal(r.over, true);
  assert.ok(r.html.includes('neg'));
  assert.equal(r.before, 0, 'months before the start date have no starting money');
});
