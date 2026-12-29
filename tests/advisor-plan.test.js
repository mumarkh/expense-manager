'use strict';
// The advisor's plan for a month, and turning it into budgets.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown, checkScreen } = require('./helpers');

after(teardown);

const spend = (amount, date, categoryId, more = {}) => entry('expense', amount, date, { accountId: 'hbl', categoryId, method: 'pos', action: 'pos', ...more });
const rec = (id, action, amount, day, more = {}) => ({ id, name: id, action, amount, accountId: 'hbl', every: 'month', day, remind: 0, next: `2027-01-${String(day).padStart(2, '0')}`, ...more });
const data = (more = {}) => baseData({ settings: { openingDate: '2026-09-01', setupDone: true, welcomeSeen: true, lastAccount: 'hbl' },
  entries: ['2026-09', '2026-10', '2026-11'].flatMap((m, i) => [entry('income', 200000, m + '-01', { accountId: 'hbl', source: 'salary', action: 'salary' }),
    spend(60000, m + '-02', 'home', i === 2 ? { recurringId: 'Rent', recurringDue: m + '-02' } : {}), spend(5200, m + '-09', 'home'), spend(30000 + i * 1000, m + '-10', 'groceries')]),
  committees: [{ id: 'c1', name: 'Office', installment: 20000, months: 10, payoutTurn: 8, startMonth: '2026-12' }],
  recurring: [rec('Rent', 'sendpay', 60000, 2, { categoryId: 'home' }), rec('Office', 'cpay', 20000, 5, { committeeId: 'c1' })], ...more });
const text = (page, sel) => page.$eval(sel, e => e.innerText.replace(/\s+/g, ' '));
async function using(d, day, fn) {
  const { page, context, errors } = await openApp(d, { beforeLoad: p => p.clock.setFixedTime(new Date(`${day}T10:00:00`)) });
  await page.evaluate(() => openSettingsPage('advisor'));
  await fn(page);
  assert.deepEqual(errors, []);
  await context.close();
}
const plan = page => page.evaluate(() => { const p = monthPlan(adviceFigures()); return p && { ym: p.ym, bills: p.bills, everyday: p.everyday, left: p.left, committee: p.committee, invest: p.invest, target: p.target, limits: p.areas.map(a => [a.cat.id, a.limit]) }; });

test('the plan adds up, and a bill recorded by hand before is not counted twice', () => using(data(), '2026-12-28', async page => {
  assert.deepEqual(await plan(page), { ym: '2027-01', bills: 60000, everyday: 36200, left: 103800, committee: 20000, invest: 0, target: 103500, limits: [['home', 65000], ['groceries', 31000]] });
  assert.match(await text(page, '#plan-card'), /Your plan for January You could set aside Rs 103,800 of your usual income of Rs 200,000 Bills.*Rs 60,000 Everyday spending.*Rs 36,200 Set aside Rs 20,000 committee, Rs 83,800 to keep Rs 103,800/);
}));

test('it becomes the budgets only when confirmed, and can be undone', () => using(data({ budgets: { target: 5000, limits: [{ categoryId: 'dining', amount: 9000 }, { categoryId: 'gone', amount: 7 }] } }), '2026-12-28', async page => {
  const before = await page.evaluate(() => db.budgets);
  await page.click('[data-useplan]');
  assert.match(await text(page, '#sheet'), /Now Plan Save each month Rs 5,000 Rs 103,500 .*Home \(general\) None Rs 65,000 .*Groceries None Rs 31,000 .*Dining & outings Rs 9,000 None/);
  assert.deepEqual(await page.evaluate(() => db.budgets), before, 'opening the sheet changes nothing');
  await page.click('#sheet [data-confirm]');
  assert.deepEqual(await page.evaluate(() => db.budgets), { target: 103500, limits: [{ categoryId: 'home', amount: 65000 }, { categoryId: 'groceries', amount: 31000 }, { categoryId: 'gone', amount: 7 }] });
  assert.match(await text(page, '#plan-card'), /These are your budgets now/);
  assert.equal(await page.$('[data-useplan]'), null);
  await page.click('#toast button');
  assert.deepEqual(await page.evaluate(() => db.budgets), before);
}));

test('weekly, yearly and finished items count in the right month', () => using(data({ recurring: [rec('Maid', 'sendpay', 1000, 1, { every: 'week', next: '2026-12-28', categoryId: 'other' }), rec('Insurance', 'sendpay', 40000, 15, { every: 'year', month: 1, categoryId: 'transport' }),
  rec('Tax', 'sendpay', 9999, 15, { every: 'year', month: 3, next: '2027-03-15', categoryId: 'other' }), rec('Fund', 'invest', 10000, 5, { investmentId: 'i1' })], investments: [{ id: 'i1', name: 'Fund', kind: 'Other' }] }), '2026-12-28', async page => {
  const p = await plan(page); // January 2027 has four Mondays
  assert.equal(p.bills, 44000); assert.equal(p.invest, 10000);
  assert.equal(p.everyday, 96200); // nothing recurring explains the rent now
}));

test('before the 20th the plan is for this month, paid bills included', () => using(data(), '2027-01-08', async page => {
  await page.evaluate(() => { db.entries.push({ ...db.entries[0], id: 'dec', date: '2026-12-01' }, { ...db.entries.find(e => e.type === 'expense'), id: 'dec2', date: '2026-12-02' }); db.recurring.forEach(r => { r.next = nextAfter(r, r.next); }); });
  const p = await plan(page);
  assert.equal(p.ym, '2027-01'); assert.equal(p.bills, 60000); assert.equal(p.committee, 20000);
}));

test('short months, missing income and the first weeks are said plainly', async () => {
  const poor = data(); poor.entries.forEach(e => { if (e.type === 'income') e.amount = 90000; });
  await using(poor, '2026-12-28', async page => {
    assert.match(await text(page, '#plan-card'), /You would be short by Rs 6,200/);
    assert.equal((await plan(page)).target, 0);
  });
  const none = data(); none.entries = none.entries.filter(e => e.type !== 'income');
  await using(none, '2026-12-28', async page => assert.match(await text(page, '#plan-card'), /Add your income/));
  const fresh = data(); fresh.settings.openingDate = '2026-12-13'; fresh.entries = [spend(100, '2026-12-14', 'home')];
  await using(fresh, '2026-12-28', async page => { assert.equal(await page.$('#plan-card'), null); assert.ok(await page.$('#advisor-early')); });
});

test('the plan is readable and easy to tap on a small phone', () => using(data({ budgets: { target: 1234567, limits: [{ categoryId: 'renovation', amount: 1234567 }] } }), '2026-12-28', async page => {
  await page.setViewportSize({ width: 320, height: 640 });
  await checkScreen(page, '#view');
  await page.click('[data-useplan]'); await checkScreen(page, '#sheet');
  await page.addStyleTag({ content: '* { font-family: "DejaVu Sans", sans-serif !important; } .plan-table { letter-spacing: .12em; }' }); await checkScreen(page, '#sheet', 'a phone with wide letters');
}));
