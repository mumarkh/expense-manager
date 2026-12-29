'use strict';
// Advisor checks on savings, investments, cards and money owed.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown, checkScreen } = require('./helpers');

after(teardown);

const spend = (amount, date, more = {}) => entry('expense', amount, date, { accountId: 'hbl', categoryId: 'home', method: 'pos', action: 'pos', ...more });
const salary = (amount, date) => entry('income', amount, date, { accountId: 'hbl', source: 'salary', action: 'salary' });
/** Three months of 100,000 in and 50,000 out, and `opening` at the start. */
const data = (opening, extra = [], more = {}) => baseData({ settings: { openingDate: '2026-01-01', setupDone: true, welcomeSeen: true, lastAccount: 'hbl', ...more.settings },
  entries: ['2026-09', '2026-10', '2026-11', '2026-12'].flatMap(m => [salary(100000, m + '-01'), spend(50000, m + '-02')]).concat(extra), ...more.rest,
  accounts: [{ id: 'hbl', name: 'HBL', kind: 'bank', emoji: '🏦', opening }, ...(more.accounts || [])] });
const text = (page, sel) => page.$eval(sel, e => e.innerText.replace(/\s+/g, ' '));
const keys = page => page.evaluate(() => adviceNow(adviceFigures()).map(hiddenKey));
async function using(d, fn, day = '2026-12-22') {
  const { page, context, errors } = await openApp(d, { beforeLoad: p => p.clock.setFixedTime(new Date(`${day}T10:00:00`)) });
  await page.click('#eye-all');
  await page.evaluate(() => openSettingsPage('advisor'));
  await fn(page);
  assert.deepEqual(errors, []);
  await context.close();
}
const open = (page, key) => page.click(`[data-advice="${key}"] .tap-in`);

test('money beyond 6 months of spending is named, and the button shows the investments', () => using(data(400000), async page => {
  assert.deepEqual(await keys(page), ['idle']); // 600,000 now, 300,000 is 6 months
  await open(page, 'idle');
  assert.match(await text(page, '#sheet'), /Rs 300,000 could do more for you/);
  await page.click('#sheet [data-act]');
  await page.waitForFunction(() => ui.tab === 'invest' && !ui.settingsPage);
  await page.evaluate(() => { db.accounts[0].opening = 110000; });
  assert.deepEqual(await keys(page), []);
}));

test('a savings target that will be missed', () => using(data(0, [spend(20000, '2026-12-10')], { rest: { budgets: { target: 40000, limits: [] } } }), async page => {
  assert.ok((await keys(page)).includes('target@2026-12'));
  await open(page, 'target@2026-12');
  assert.match(await text(page, '#sheet'), /Rs 10,000 short of your savings target.*You spent Rs 70,000 of Rs 100,000 That leaves Rs 30,000/);
}));

test('investments: below the comparison rate, losing, growing, and values to update', () => {
  const inv = (id, date, value, on) => ({ inv: { id, name: id, kind: 'Other' }, put: entry('invest', 100000, date, { accountId: 'hbl', investmentId: id, action: 'invest' }), val: value && { id: 'v' + id, investmentId: id, date: on, value, createdAt: '2026-12-01T00:00:00Z' } });
  const all = [inv('Slow', '2025-12-20', 103000, '2026-12-20'), inv('Bad', '2025-12-20', 90000, '2026-12-20'), inv('Good', '2025-12-20', 120000, '2026-12-20'), inv('Old', '2025-12-20', 101000, '2026-10-01'), inv('Never', '2026-06-01')];
  return using(data(500000, all.map(a => a.put), { settings: { compareRate: 10 }, rest: { investments: all.map(a => a.inv), valuations: all.map(a => a.val).filter(Boolean) } }), async page => {
    assert.deepEqual(await keys(page), ['invest:Bad', 'invest:Slow', 'values']);
    assert.match(await text(page, '#view'), /Bad is losing money -10% a year.*Slow earns less than your 10% \+3% a year.*Update the value of 2 investments/);
    assert.match(await text(page, '#view'), /Good is growing \+20% a year/);
    await open(page, 'invest:Slow');
    assert.match(await text(page, '#sheet'), /It was worth Rs 103,000.*About Rs 7,2\d\d less in a year/);
    await page.click('#sheet [data-close]');
    await open(page, 'values');
    assert.match(await text(page, '#sheet'), /Never No value added yet.*Old Last updated 82 days ago/);
    await page.click('#sheet [data-act]');
    assert.match(await text(page, '#sheet'), /What is it worth now/);
  });
});

test('card bills, loans due and money lent are followed up', () => {
  const card = { id: 'cc', name: 'Visa', kind: 'bank', emoji: '💳', opening: 0, card: { limit: 100000, billDay: 5, payDay: 25, remind: 3 } };
  const at = (type, amount, date, more) => entry(type, amount, date, { accountId: 'hbl', ...more });
  return using(data(100000, [spend(30000, '2026-12-03', { accountId: 'cc', categoryId: 'renovation' }), at('transfer', 10000, '2026-12-10', { action: 'move', method: 'own', toAccountId: 'cc' }),
    at('borrow', 15000, '2026-11-10', { personId: 'sara', payBy: '2026-12-26' }), at('borrow', 9000, '2026-11-10', { personId: 'omar', payBy: '2027-03-01' }),
    at('lend', 8000, '2026-09-01', { personId: 'ali' }), at('repay', 1000, '2026-09-15', { personId: 'ali' }), at('lend', 8000, '2026-12-01', { personId: 'zed' })],
  { accounts: [card], rest: { people: ['sara', 'omar', 'ali', 'zed'].map(id => ({ id, name: id[0].toUpperCase() + id.slice(1) })) } }), async page => {
    assert.deepEqual(await keys(page), ['card:cc@2026-12', 'borrowed:sara@2026-12', 'lent:ali']);
    assert.match(await text(page, '#view'), /Pay the other Rs 20,000 of Visa Pay it by 25 Dec.*Pay back Rs 15,000 to Sara It is due on 26 Dec.*Ali has not paid back for 3 months Still owed to you: Rs 7,000/);
    await open(page, 'card:cc@2026-12'); await page.click('#sheet [data-act]');
    assert.equal(await page.inputValue('#k-amount'), '20,000');
    await page.click('#sheet [type=submit]');
    assert.deepEqual(await keys(page), ['borrowed:sara@2026-12', 'lent:ali']);
    await page.evaluate(() => { if (!document.querySelector('#sheet').hidden) closeSheet(); });
    await page.click('#eye-all');
    assert.match(await text(page, '#view'), /Pay back Rs •••• to Sara/, 'amounts owed follow the eye');
    await page.clock.setFixedTime(new Date('2026-12-30T10:00:00'));
    await page.evaluate(() => render());
    assert.match(await text(page, '#view'), /You promised it by 26 Dec/);
  });
});

test('paid committees are praised only when up to date', () => using(data(150000, [1, 2].map(i => entry('committee_pay', 5000, `2026-1${i}-05`, { accountId: 'hbl', committeeId: 'c' })), { rest: { committees: [{ id: 'c', name: 'Office', installment: 5000, months: 10, payoutTurn: 4, startMonth: '2026-11' }] } }), async page => {
  assert.match(await text(page, '#view'), /Every committee installment is paid Office, 2 of 10/);
  await page.evaluate(() => { db.entries = db.entries.filter(e => e.date !== '2026-12-05'); render(); });
  assert.doesNotMatch(await text(page, '#view'), /Every committee/);
}));

test('names are shown as text, and the sheets fit a small phone', () => {
  const evil = '<img src=x onerror="window.hacked=1">';
  return using(data(900000, [entry('lend', 8000, '2026-06-01', { accountId: 'hbl', personId: 'p' }), entry('invest', 50000, '2025-12-01', { accountId: 'hbl', investmentId: 'i' }), entry('invest', 50000, '2025-12-01', { accountId: 'hbl', investmentId: 'j' }), entry('borrow', 900, '2026-11-01', { accountId: 'hbl', personId: 'q', payBy: '2026-12-20' })],
    { rest: { people: [{ id: 'p', name: evil }, { id: 'q', name: evil }], investments: [{ id: 'i', name: evil, kind: 'Other' }, { id: 'j', name: evil, kind: 'Other' }], valuations: [{ id: 'v', investmentId: 'i', date: '2026-12-20', value: 40000 }] } }), async page => {
    await page.setViewportSize({ width: 320, height: 640 });
    await checkScreen(page, '#view');
    const found = await keys(page);
    assert.deepEqual([...found].sort(), ['borrowed:q@2026-12', 'idle', 'invest:i', 'lent:p', 'values']);
    for (const k of found) { await page.evaluate(key => adviceDetail(key), k); await checkScreen(page, '#sheet', k); }
    assert.equal(await page.$('#sheet img, #view img'), null);
    assert.equal(await page.evaluate(() => window.hacked), undefined);
  });
});
