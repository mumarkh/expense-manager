'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, openNewEntry, pickAction, baseData, entry, teardown, checkScreen, importFile } = require('./helpers');

after(teardown);

const at = { beforeLoad: page => page.clock.setFixedTime(new Date('2026-12-22T10:00:00')) };
const ali = { people: [{ id: 'p', name: 'Ali' }] };
const loan = (type, amount, date, more = {}) => entry(type, amount, date, { personId: 'p', action: type, ...(type === 'forgiven' ? {} : { accountId: 'hbl' }), ...more });
const flat = (page, sel) => page.$eval(sel, e => e.innerText.replace(/\s+/g, ' '));

test('borrowed money is not income, paying back is not spending, and what is owed lowers the net worth', async () => {
  const { page, context, errors } = await openApp(baseData({ ...ali, entries: [loan('borrow', 60000, '2026-12-01'), loan('payback', 20000, '2026-12-10')] }), at);
  const r = await page.evaluate(() => ({ f: flows(db.entries), bal: accountBalance('hbl'), owed: borrowedOutstanding(), lent: lendingOutstanding() }));
  assert.deepEqual([r.f.income, r.f.spent, r.f.saved, r.f.borrowed, r.f.kept], [0, 0, 0, 40000, 40000]);
  assert.deepEqual([r.bal, r.owed, r.lent], [140000, 40000, 0]);
  await page.click('.tabs button[data-tab="invest"]'); await page.click('#eye-all');
  assert.match(await flat(page, '.money-card'), /Rs 105,000 .*Borrowed [-−]Rs 40,000/);
  assert.match(await flat(page, '[data-lender]'), /Ali Paid back Rs 20,000 of Rs 60,000 Rs 40,000 you owe/);
  assert.equal(await page.$('[data-person]'), null, 'not listed as someone who owes you');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a loan is entered with a new person and a date, shows when due, and is paid back from there', async () => {
  const { page, context, errors } = await openApp(baseData(), at);
  await page.evaluate(() => toggleAmounts(true));
  await openNewEntry(page);
  await page.fill('#f-amount', '50000');
  await pickAction(page, 'borrow');
  await page.fill('#f-newperson', 'Sara'); await page.fill('#f-payby', '2026-12-24');
  await page.click('#sheet [type=submit]');
  const due = await flat(page, '.due-card');
  assert.match(due, /Pay back Sara Due in 2 days · Rs 50,000/);
  const plan = await page.evaluate(() => reminderPlan(new Date('2026-12-20T10:00:00')).map(x => x.title));
  assert.deepEqual(plan, ['Pay back Sara: is due in 3 days', 'Pay back Sara: is due today', 'Your plan for January is ready', 'Your plan for February is ready']);
  await page.click('[data-payback]');
  assert.equal(await page.inputValue('#f-amount'), '50,000');
  await page.fill('#f-amount', '30000'); await page.click('#sheet [type=submit]');
  assert.match(await flat(page, '.due-card'), /Rs 20,000/);
  await page.click('.tabs button[data-tab="invest"]');
  await page.click('[data-lender]');
  await page.click('[data-forgiven]');
  assert.match(await flat(page, '#sheet'), /You owe Rs 0/);
  assert.equal(await page.evaluate(() => flows(db.entries).income), 20000, 'the part let go counts as income');
  await page.click('.tabs button[data-tab="home"]', { force: true }).catch(() => {});
  assert.equal(await page.evaluate(() => otherDues().length), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the oldest loan is covered first when working out the pay-back date', async () => {
  const { page, context } = await openApp(baseData({ ...ali, entries: [loan('borrow', 1000, '2026-10-01', { payBy: '2026-11-01' }), loan('borrow', 2000, '2026-11-01', { payBy: '2027-02-01' }), loan('payback', 1000, '2026-11-02')] }), at);
  assert.deepEqual(await page.evaluate(() => { const s = borrowSummary(db.people[0]); return [s.owed, s.payBy]; }), [2000, '2027-02-01']);
  await context.close();
});

test('one person can owe you and be owed, each side on its own, and deletes can be undone', async () => {
  const { page, context, errors } = await openApp(baseData({ ...ali, entries: [entry('lend', 500, '2026-12-01', { personId: 'p', accountId: 'hbl', action: 'lend' }), loan('borrow', 900, '2026-12-02'), loan('forgiven', 100, '2026-12-03')] }), at);
  await page.evaluate(() => toggleAmounts(true));
  await page.click('.tabs button[data-tab="invest"]');
  await page.click('[data-person]');
  assert.doesNotMatch(await page.innerText('#sheet'), /Borrowed/);
  await page.evaluate(() => closeSheet());
  await page.waitForTimeout(100);
  await page.click('[data-lender]');
  assert.match(await flat(page, '#sheet'), /You owe Rs 800/);
  await page.click('#sheet [data-edit]:has-text("Let go by")');
  await page.click('[data-del]');
  assert.equal(await page.evaluate(() => borrowedOutstanding()), 900);
  await page.evaluate(() => { restoreFromTrash(db.trash[0]); });
  assert.equal(await page.evaluate(() => borrowedOutstanding()), 800);
  assert.match(await page.evaluate(() => statementHtml(statementLayout(monthStatement('2026-12')))), /Less: borrowed/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('names are never run as code, and bad dates in a backup are dropped', async () => {
  const { page, context, errors } = await openApp(baseData(), at);
  await importFile(page, baseData({ people: [{ id: 'p', name: '<img src=x onerror=window.hacked=1>' }], entries: [loan('borrow', 900, '2026-12-02', { payBy: '2026-12-22' }), loan('borrow', 5, '2026-12-02', { payBy: '"><b>' })] }));
  assert.equal(await page.evaluate(() => db.entries.filter(e => e.payBy).length), 1);
  for (const t of ['home', 'invest', 'history']) { await page.click(`.tabs button[data-tab="${t}"]`); assert.equal(await page.$('#view img'), null); }
  await page.click('.tabs button[data-tab="invest"]'); await page.click('[data-lender]');
  assert.equal(await page.$('#sheet img'), null);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the borrowing screens are readable and easy to tap on a small phone', async () => {
  const { page, context } = await openApp(baseData({ ...ali, entries: [loan('borrow', 60000, '2026-12-01', { payBy: '2026-12-20' }), loan('payback', 20000, '2026-12-10')] }), at);
  await page.setViewportSize({ width: 320, height: 640 });
  await checkScreen(page, '#view');
  await page.click('.tabs button[data-tab="invest"]'); await checkScreen(page, '#view');
  await page.evaluate(() => lenderDetail('p')); await checkScreen(page, '#sheet');
  await page.evaluate(() => entryForm(null, { action: 'borrow' })); await checkScreen(page, '#sheet');
  await page.evaluate(() => entryForm(null, { action: 'payback' })); await checkScreen(page, '#sheet');
  await context.close();
});
