'use strict';
// Reports in three tabs, and the Savings screen: what you own first, with this month's saving one tap away.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { checkScreen, openApp, baseData, entry, teardown } = require('./helpers');

after(teardown);

const beforeLoad = page => page.clock.setFixedTime(new Date('2026-05-10T12:00:00'));
const buy = (amount, date, categoryId = 'home', more = {}) => entry('expense', amount, date, { action: 'pos', method: 'pos', accountId: 'hbl', categoryId, ...more });
const pay = (amount, date) => entry('income', amount, date, { action: 'salary', source: 'salary', accountId: 'hbl' });
const flat = s => s.replace(/\s+/g, ' ');
const open = async (data, tab) => {
  const app = await openApp({ ...data, settings: { ...data.settings, openingDate: '2024-01-01' } }, { beforeLoad });
  await app.page.click(`.tabs button[data-tab="${tab}"]`);
  app.text = async (sel = '#view') => flat(await app.page.innerText(sel));
  return app;
};

test('Spending opens first: the total, the change, every area, and how it was paid', async () => {
  const { page, context, errors, text } = await open(baseData({ entries: [
    buy(1000, '2026-04-05'), buy(3000, '2026-05-02'), buy(1000, '2026-05-03', 'groceries', { action: 'spend', method: 'cash', accountId: 'cash' }),
  ] }), 'reports');
  assert.match(await text(), /Spent so far Rs 4,000 Average per day Rs 400 10 days ▲ Rs 3,000 more than by 10 Apr/);
  assert.match(await text(), /Rs 3,000 75%[\s\S]*Rs 1,000 25%/);
  assert.match(await text(), /How you paid HBL 75%, CASH 25%/);
  await page.click('[data-repopen="paid"]');
  assert.equal(await page.locator('[data-spend^="acc:"]').count(), 2);
  await page.click('[data-repopen="paid"]');
  assert.equal(await page.locator('[data-spend^="acc:"]').count(), 0, 'a second tap folds it again');
  assert.equal(await page.isDisabled('[data-rep="1"]'), true, 'nothing after this month');
  await page.click('[data-rep="-1"]');
  assert.match(await text(), /Spent Rs 1,000/);
  await context.close();
  assert.deepEqual(errors, []);
});

test('the Savings tab adds up, and keeps balances hidden until the eye is tapped', async () => {
  const { page, context, errors, text } = await open(baseData({ entries: [
    pay(100000, '2026-05-01'), buy(40000, '2026-05-02'),
    entry('invest', 10000, '2026-05-03', { action: 'invest', accountId: 'hbl', investmentId: 'i1' }),
  ], investments: [{ id: 'i1', name: 'Gold', kind: 'Gold' }] }), 'reports');
  await page.click('[data-repview="savings"]');
  assert.match(await text(), /Saved so far Rs 60,000 Spent 40% of income Saved 60%/);
  assert.match(await text(), /Kept in your accounts Rs 50,000 Into investments Rs 10,000/);
  assert.doesNotMatch(await text(), /Rs 105,000|Rs 165,000/, 'balances stay hidden');
  await page.click('#eye-all');
  assert.match(await text(), /Money at start of month Rs 105,000 \+ Income Rs 100,000 − Spent Rs 40,000 Left after spending Rs 165,000/);

  await page.click('[data-kind="year"]');
  assert.match(await text(), /Your money this year/, 'changing the period keeps the tab');
  await context.close();
  assert.deepEqual(errors, []);
});

test('Savings tab: nothing recorded, and spending above the income', async () => {
  let app = await open(baseData(), 'reports');
  assert.match(await app.text(), /No expenses in this period/);
  await app.page.click('[data-repview="savings"]');
  assert.match(await app.text(), /Saved so far Rs 0 No income in this period/);
  await app.context.close();

  app = await open(baseData({ entries: [pay(1000, '2026-05-01'), buy(3000, '2026-05-02')] }), 'reports');
  await app.page.click('[data-repview="savings"]');
  assert.match(await app.text(), /Used from earlier money Rs 2,000/);
  assert.match(await app.text(), /Spent 300% of income/);
  assert.equal(await app.page.$eval('.split', e => e.children.length), 1, 'the bar is full, not longer');
  await app.context.close();
  assert.deepEqual(app.errors, []);
});

test('Savings screen: parts add up to what you own, also when a committee is still to be paid back', async () => {
  const { page, context, errors, text } = await open(baseData({ entries: [
    pay(50000, '2026-05-01'),
    entry('committee_receive', 12000, '2026-05-01', { action: 'cpayout', accountId: 'hbl', committeeId: 'c1' }),
    entry('committee_pay', 1000, '2026-05-01', { action: 'cpay', accountId: 'hbl', committeeId: 'c1' }),
    entry('lend', 5000, '2026-05-02', { action: 'lend', accountId: 'hbl', personId: 'p1' }),
  ], people: [{ id: 'p1', name: 'Ali' }], committees: [{ id: 'c1', name: 'Office', installment: 1000, months: 12, payoutTurn: 1, startMonth: '2026-05' }] }), 'invest');
  assert.doesNotMatch(await text('.money-card'), /\d,\d/, 'hidden at first');
  assert.equal(await page.$eval('.split', e => e.children.length), 0, 'nor do the shares show');
  await page.click('#eye-all');
  // 105,000 + 50,000 + 12,000 − 1,000 − 5,000 = 161,000 in accounts; −11,000 owed; 5,000 lent.
  assert.match(await text('.money-card'), /Rs 155,000 Accounts Rs 161,000 Investments Rs 0 Committees, still to pay -Rs 11,000 Lent out Rs 5,000/);
  assert.match(await text(), /Office 1 of 12 paid · payout received, you still owe/);
  assert.match(await text(), /Ali Returned Rs 0 of Rs 5,000/);
  await page.click('[data-savedmonth]');
  assert.deepEqual(await page.evaluate(() => [ui.tab, ui.reportView, ui.reportKind]), ['reports', 'savings', 'month']);
  await context.close();
  assert.deepEqual(errors, []);
});

test('Reports and Savings fit a small phone with long names and large amounts', async () => {
  const long = 'Averyveryverylongnamewithoutanyspacesinit';
  const d = baseData({ entries: [pay(999999999999, '2026-05-01'), buy(888888888888, '2026-05-02'), entry('lend', 1000000, '2026-05-02', { action: 'lend', accountId: 'hbl', personId: 'p1' })], people: [{ id: 'p1', name: long }] });
  d.accounts[0].name = long.slice(0, 30);
  const { page, context, errors } = await open(d, 'reports');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => toggleAmounts(true));
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  await page.click('[data-repopen="paid"]');
  assert.ok(await fits(), 'spending');
  for (const v of ['compared', 'savings']) { await page.click(`[data-repview="${v}"]`); assert.ok(await fits(), v); }
  await page.click('.tabs button[data-tab="invest"]');
  assert.ok(await fits(), 'Savings');
  await context.close();
  assert.deepEqual(errors, []);
});

test('How you paid: one list of accounts, with the split by method and no figure twice', async () => {
  const d = baseData({ entries: [buy(3000, '2026-05-02'), buy(2000, '2026-05-03', 'home', { action: 'sendpay', method: 'transfer' }),
    buy(500, '2026-05-03', 'home', { accountId: 'mee' }), buy(1000, '2026-05-04', 'home', { action: 'cashspend', method: 'cash', accountId: 'cash' })] });
  d.accounts.push({ id: 'mee', name: 'Meezan', kind: 'bank', emoji: '🏦', opening: 0 });
  const { page, context, errors, text } = await open(d, 'reports');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.click('[data-repopen="paid"]');
  assert.doesNotMatch(await text(), /Paid from/);
  const rows = (await page.$$eval('.bank-sub li', els => els.map(e => e.innerText))).map(x => flat(x).replace(/ ?›$/, ''));
  assert.deepEqual(rows, ['🏦 HBL POS / card Rs 3,000 · Bank transfer Rs 2,000 Rs 5,000', '💵 CASH Rs 1,000', '🏦 Meezan POS / card Rs 500', 'POS / card All accounts together Rs 3,500']);
  await checkScreen(page, '#view');
  await page.click('[data-spend="method:pos"]');
  assert.match(await text('#sheet'), /Rs 3,500/);
  const pdf = await page.evaluate(() => reportLayout('2026-05').sections.find(x => x.title === 'How you paid').rows.map(r => r.cells.map(c => c.text ?? c).join(' ')));
  assert.deepEqual(pdf, ['HBL 77% 5,000', 'HBL, POS / card 46% 3,000', 'HBL, Bank transfer 31% 2,000', 'CASH 15% 1,000', 'Meezan 8% 500', 'POS / card, all accounts 54% 3,500']);
  await context.close();
  assert.deepEqual(errors, []);
});

test('the average per day counts the days up to today, from the day tracking started', async () => {
  const d = baseData({ entries: [buy(1000, '2026-04-30'), buy(3000, '2026-05-02'), buy(1000, '2026-05-09'), buy(700, '2026-05-20')] });
  let { page, context, errors, text } = await open(d, 'home');
  assert.match(await text('#month-card .per-day'), /^Average per day Rs 400 10 days$/, 'an expense dated ahead is not part of it');
  await page.click('.tabs button[data-tab="reports"]');
  await page.click('[data-rep="-1"]');
  assert.match(await text('.per-day'), /Rs 33 30 days$/, 'a finished month counts all its days');
  await context.close();
  assert.deepEqual(errors, []);

  const opened = async (openingDate, entries) => {
    const app = await openApp({ ...baseData({ entries }), settings: { ...baseData().settings, openingDate } }, { beforeLoad });
    const found = await app.page.locator('.per-day').allInnerTexts();
    await app.context.close();
    assert.deepEqual(app.errors, []);
    return found.map(flat);
  };
  assert.deepEqual(await opened('2026-05-06', [buy(1000, '2026-05-08')]), ['Average per day Rs 200 5 days since 6 May']);
  assert.deepEqual(await opened('2026-05-10', [buy(1000, '2026-05-10')]), [], 'on the first day it would only repeat the total');
  assert.deepEqual(await opened('2026-05-01', []), [], 'nothing spent');
});

test('money that comes back from a loan is not shown as a loss', async () => {
  const { page, context } = await openApp(baseData({ people: [{ id: 'p', name: 'Ali' }], entries: [entry('lend', 50000, '2026-01-12', { accountId: 'hbl', personId: 'p' }), entry('repay', 20000, '2026-02-15', { accountId: 'hbl', personId: 'p' })] }));
  const row = await page.evaluate(() => { const d = document.createElement('div'); d.innerHTML = savingsBreakdown(flows(db.entries.filter(e => e.date >= '2026-02-01'))); const li = [...d.querySelectorAll('li')].find(x => /Loans returned/.test(x.textContent)); return [li.querySelector('.amt').className.trim(), li.textContent.replace(/\s+/g, ' ')]; });
  assert.equal(row[0], 'amt');
  assert.match(row[1], /Loans returned to you ?back in your accounts, so not new savings[-−]Rs 20,000/);
  const off = await page.evaluate(() => { db.entries.push({ id: 'w', type: 'writeoff', amount: 30000, date: '2026-02-20', personId: 'p' }); const f = flows(db.entries.filter(e => e.date >= '2026-02-01')); return savingsBreakdown(f).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); });
  assert.match(off, /Loans returned to you .*[-−]Rs 20,000 Loans written off will not come back [-−]Rs 30,000/, 'a written-off loan is a loss of its own');
  await context.close();
});
