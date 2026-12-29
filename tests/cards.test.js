'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, openNewEntry, pickAction, baseData, entry, teardown, checkScreen, importFile, openSettings } = require('./helpers');

after(teardown);

const at = { beforeLoad: page => page.clock.setFixedTime(new Date('2026-12-22T10:00:00')) };
const withCard = (entries = [], card = {}, more = {}) => {
  const d = baseData({ entries, ...more });
  d.accounts.push({ id: 'cc', name: 'Visa', kind: 'bank', emoji: '💳', opening: -20000, card: { limit: 200000, billDay: 10, payDay: 30, remind: 3, ...card } });
  return d;
};
const buy = (amount, date) => entry('expense', amount, date, { accountId: 'cc', categoryId: 'groceries', method: 'pos', action: 'pos' });
const pay = (amount, date) => entry('transfer', amount, date, { accountId: 'hbl', toAccountId: 'cc', method: 'own', action: 'move' });
const flat = (page, sel) => page.$eval(sel, e => e.innerText.replace(/\s+/g, ' '));

test('purchases count when made, paying the bill does not, and what is owed is kept apart from your money', async () => {
  const { page, context, errors } = await openApp(withCard([buy(15200, '2026-12-05'), buy(8900, '2026-12-19'), pay(5000, '2026-12-20')]), at);
  const r = await page.evaluate(() => {
    const st = statement(periodRange('month', new Date()), 'all'), f = flows(db.entries), b = cardBill(cards()[0]);
    return { spent: f.spent, money: totalInAccounts(), owed: cardsOwed(), out: st.moneyOut, listed: st.spent, closing: st.closing, b: [b.date, b.amount, b.left, b.payBy, b.since.length] };
  });
  assert.deepEqual([r.spent, r.money, r.owed], [24100, 100000, 39100]);
  assert.deepEqual([r.out, r.listed, r.closing], [5000, 0, 100000], 'History of all accounts ends at the money you have');
  assert.deepEqual(r.b, ['2026-12-10', 35200, 30200, '2026-12-30', 2]);
  await page.click('#eye-all');
  assert.match(await flat(page, '.money-card'), /Rs 100,000 .*Visa you owe Rs 39,100/);
  await page.click('.tabs button[data-tab="invest"]');
  assert.match(await flat(page, '.money-card'), /Rs 60,900 .*Credit cards [-−]Rs 39,100/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the bill shows under Due now, can be corrected, and is paid as a transfer', async () => {
  const { page, context, errors, dialogs } = await openApp(withCard([buy(15200, '2026-12-05'), buy(8900, '2026-12-19')], { payDay: 24 }), at);
  await page.evaluate(() => toggleAmounts(true));
  assert.match(await flat(page, '.due-card'), /Visa bill Due in 2 days · Rs 35,200/);
  assert.deepEqual(await page.evaluate(() => reminderPlan(new Date('2026-12-20T10:00:00')).map(x => x.title)), ['Visa bill: is due in 3 days', 'Visa bill: is due today', 'Your plan for January is ready', 'Your plan for February is ready']);
  await page.click('#view [data-card]');
  assert.match(await flat(page, '#sheet'), /You owe Rs 44,100 Rs 155,900 of your Rs 200,000 limit is free Last bill, 10 Dec Rs 35,200 Pay by 24 Dec in 2 days/);
  await page.click('[data-fix]');
  assert.equal(await page.inputValue('#ask-value'), '35,200');
  await page.fill('#ask-value', ''); await page.click('#sheet [type=submit]');
  assert.equal(await page.isVisible('#ask-value'), true, 'an empty box does not make the bill 0');
  await page.fill('#ask-value', '36000'); assert.equal(await page.inputValue('#ask-value'), '36,000');
  await page.click('#sheet [type=submit]');
  assert.match(await flat(page, '#sheet'), /Last bill, 10 Dec Rs 36,000/);
  await page.click('#sheet [data-pay]');
  assert.equal(await page.inputValue('#k-amount'), '36,000');
  await page.click('[data-how="all"]');
  assert.equal(await page.inputValue('#k-amount'), '44,100');
  await page.click('[data-how="bill"]');
  await page.click('#sheet [type=submit]');
  const r = await page.evaluate(() => ({ bank: accountBalance('hbl'), owed: cardsOwed(), left: cardBill(cards()[0]).left, spent: flows(db.entries).spent, title: entryTitle(db.entries.at(-1)).name }));
  assert.deepEqual(r, { bank: 64000, owed: 8100, left: 0, spent: 24100, title: 'Visa bill paid' });
  assert.equal(dialogs.length, 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a card is added from Accounts, buys things, and cannot receive a salary', async () => {
  const { page, context, errors } = await openApp(baseData(), at);
  await openSettings(page, 'accounts');
  await page.click('[data-newacct]'); await page.click('[data-newcard]');
  await page.fill('#k-name', 'Master'); await page.fill('#k-limit', '50000'); await page.fill('#k-owe', '1000'); await page.fill('#k-bill', '32'); await page.fill('#k-pay', '5');
  await page.click('#sheet [type=submit]');
  assert.equal(await page.isVisible('#sheet'), true, 'day 32 does not exist');
  await page.fill('#k-bill', '31'); await page.click('#sheet [type=submit]');
  const card = await page.evaluate(() => ({ ...cards()[0], id: 0 }));
  assert.deepEqual(card, { id: 0, name: 'Master', kind: 'bank', emoji: '💳', opening: -1000, number: '', card: { limit: 50000, billDay: 31, payDay: 5, remind: 3 } });
  assert.deepEqual(await page.evaluate(() => { const b = cardBill(cards()[0]); return [b.date, b.payBy]; }), ['2026-11-30', '2026-12-05'], 'a short month bills on its last day');
  await page.evaluate(() => { db.settings.lastAccount = cards()[0].id; });
  await page.click('.tabs button[data-tab="home"]');
  await openNewEntry(page); await page.fill('#f-amount', '700');
  await pickAction(page, 'pos'); await page.click('#sheet [type=submit]');
  assert.equal(await page.evaluate(() => cardsOwed()), 1700);
  await openNewEntry(page); await page.fill('#f-amount', '9000');
  await pickAction(page, 'salary'); await page.click('#sheet [type=submit]');
  assert.deepEqual(await page.evaluate(() => [cardsOwed(), accountBalance('hbl')]), [1700, 109000]);
  await openSettings(page, 'accounts');
  await page.click('[data-setup]');
  assert.equal(await page.$$eval('#sheet [data-k="name"]', i => i.some(x => x.value === 'Master')), false, 'setup is only about your own money');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the monthly statement lists cards on their own and still adds up', async () => {
  const { page, context } = await openApp(withCard([buy(15200, '2026-12-05'), pay(5000, '2026-12-20'), entry('transfer', 2000, '2026-12-03', { accountId: 'hbl', toAccountId: 'cash', method: 'atm', action: 'atm' })]), at);
  const r = await page.evaluate(() => { const s = monthStatement('2026-12'); return { own: s.ownTransfers, names: s.accounts.map(a => a.account.name), out: s.accounts.reduce((n, a) => n + a.moneyOut, 0) - s.ownTransfers, all: s.all.moneyOut,
    card: statementLayout(s).sections.find(x => x.title === 'Credit cards').rows[0].cells }; });
  assert.deepEqual([r.own, r.names, r.out === r.all], [2000, ['HBL', 'CASH'], true]);
  assert.deepEqual(r.card, ['Visa', '20,000', '15,200', '5,000', { text: '30,200', bold: true }]);
  await context.close();
});

test('bad card details in a backup are repaired, and a name is never run as code', async () => {
  const { page, context, errors } = await openApp(baseData(), at);
  const d = withCard([buy(5, '2026-12-19')], { limit: 'x', billDay: 99, payDay: '<b>', remind: 44, fixed: { date: 'x', amount: 1 }, evil: 1 });
  d.accounts[2].name = '<img src=x onerror=window.hacked=1>';
  d.accounts[1].card = { limit: 5 };
  await importFile(page, d);
  assert.deepEqual(await page.evaluate(() => [cards().length, cards()[0].card]), [1, { limit: 0, billDay: 1, payDay: 15, remind: 3 }]);
  await page.click('.tabs button[data-tab="home"]');
  await page.click('#view [data-card]');
  assert.equal(await page.$('#view img, #sheet img'), null);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.deepEqual(errors, []);
  await context.close();
});

test('History of all accounts keeps card purchases apart from money out, and the card screens fit a small phone', async () => {
  const { page, context, errors } = await openApp(withCard([buy(15200, '2026-12-05'), buy(8900, '2026-12-20'), pay(5000, '2026-12-20')], { payDay: 24 }), at);
  await page.setViewportSize({ width: 320, height: 640 });
  await checkScreen(page, '#view');
  await page.click('.tabs button[data-tab="history"]'); await checkScreen(page, '#view');
  const text = await flat(page, '#view');
  assert.match(text, /Out Rs 5,000 Card Rs 8,900/); assert.match(text, /Visa bill paid HBL −Rs 5,000/);
  await page.click('.tabs button[data-tab="invest"]'); await checkScreen(page, '#view');
  for (const call of ["cardDetail('cc')", "payCardForm('cc')", 'cardForm()', 'cardForm(cards()[0])', "entryForm(null, { action: 'pos', accountId: 'cc' })", 'accountForm()']) {
    await page.evaluate(call); await checkScreen(page, '#sheet', call);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('paying a bill uses the same rows as a new entry', async () => {
  const { page, context, errors } = await openApp(withCard([buy(15200, '2026-12-05')], { payDay: 24 }), at);
  await page.evaluate(() => payCardForm('cc'));
  const rows = async () => (await page.$$eval('#sheet .form-row', r => r.map(x => x.innerText.replace(/\s+/g, ' ').trim())));
  assert.deepEqual(await rows(), ['From 🏦 HBL', 'Date Today']);
  await page.click('#sheet [data-open]'); await page.click('#sheet [data-set][data-v="cash"]');
  await page.fill('#k-date', '2026-12-21');
  assert.deepEqual(await rows(), ['From 💵 CASH', 'Date Yesterday']);
  await page.click('#sheet [type=submit]');
  assert.deepEqual(await page.evaluate(() => { const e = db.entries.at(-1); return [e.accountId, e.toAccountId, e.date]; }), ['cash', 'cc', '2026-12-21']);
  assert.deepEqual(errors, []);
  await context.close();
});
