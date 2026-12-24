'use strict';
// Tapping a spending row (Home top spending, Reports categories / payment method / account) opens its entries.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown } = require('./helpers');

after(teardown);

const pad = n => String(n).padStart(2, '0');
const now = new Date();
const thisMonth = d => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(d)}`;
const lastYear = now.getFullYear() - 1;

function data() {
  return baseData({ entries: [
    entry('expense', 1000, thisMonth(1), { id: 'g1', action: 'pos', method: 'pos', accountId: 'hbl', categoryId: 'groceries', note: 'Weekly shop' }),
    entry('expense', 2500, thisMonth(2), { id: 'g2', action: 'spend', method: 'cash', accountId: 'cash', categoryId: 'groceries' }),
    entry('expense', 4000, thisMonth(1), { id: 'h1', action: 'pos', method: 'pos', accountId: 'hbl', categoryId: 'home' }),
    entry('income', 90000, thisMonth(1), { id: 'i1', action: 'salary', source: 'salary', accountId: 'hbl' }),
    entry('expense', 700, `${lastYear}-03-10`, { id: 'g3', action: 'pos', method: 'pos', accountId: 'hbl', categoryId: 'groceries' }),
    entry('expense', 300, `${lastYear}-11-05`, { id: 'g4', action: 'spend', method: 'cash', accountId: 'cash', categoryId: 'groceries' }),
  ] });
}

const sheetOpen = page => page.evaluate(() => !document.querySelector('#sheet').hidden);
const sheetIds = page => page.$$eval('#sheet [data-edit]', els => els.map(e => e.dataset.edit));

test('Home top spending opens that category for this month, and editing returns to the list', async () => {
  const { page, context, errors } = await openApp(data());
  try {
    await page.click('#view [data-spend="cat:groceries"]');
    assert.ok(await sheetOpen(page));
    assert.deepEqual(await sheetIds(page), ['g2', 'g1'], 'only this month\'s groceries, newest first');
    const text = await page.textContent('#sheet');
    assert.match(text, /Groceries/);
    assert.match(text, /Rs 3,500/);
    assert.match(text, /47% of spending · 2 entries/);

    // Open an entry, change its amount, save: the list comes back with the new total.
    await page.click('#sheet [data-edit="g1"]');
    await page.fill('#f-amount', '1500');
    await page.click('#sheet button[type=submit]');
    assert.ok(await sheetOpen(page), 'back on the list after saving');
    assert.match(await page.textContent('#sheet'), /Rs 4,000/);

    // Close the list.
    await page.click('#sheet [data-close]');
    assert.equal(await sheetOpen(page), false);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('Reports year view lists the whole year with a month split', async () => {
  const { page, context, errors } = await openApp(data());
  try {
    await page.evaluate(y => { ui.tab = 'reports'; ui.reportKind = 'year'; ui.reportAnchor = new Date(y, 5, 1); render(); }, lastYear);
    await page.click('#where-money [data-spend="cat:groceries"]');
    assert.deepEqual(await sheetIds(page), ['g4', 'g3']);
    assert.equal(await page.$$eval('#sheet .chart .col', c => c.length), 12);
    assert.match(await page.textContent('#sheet'), /100% of spending/);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('"How you paid" rows open their entries', async () => {
  const { page, context, errors } = await openApp(data());
  try {
    await page.click('.tabs button[data-tab="reports"]');
    await page.click('[data-repopen="paid"]');
    await page.click('#view [data-spend="acc:cash"]');
    assert.deepEqual(await sheetIds(page), ['g2']);
    await page.click('#sheet [data-close]');
    await page.click('#view [data-spend="acc:hbl"]');
    assert.deepEqual((await sheetIds(page)).sort(), ['g1', 'h1']);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('phone back closes the entry first, then the list, and stays in the app', async () => {
  const { page, context, errors } = await openApp(data());
  try {
    const url = page.url();
    await page.click('#view [data-spend="cat:groceries"]');
    await page.click('#sheet [data-edit="g2"]');
    assert.ok(await page.$('#f-amount'));
    await page.goBack();
    await page.waitForFunction(() => !document.querySelector('#f-amount'));
    assert.deepEqual(await sheetIds(page), ['g2', 'g1'], 'back returns to the list');
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('#sheet').hidden);
    assert.equal(page.url(), url);

    // Closing in code leaves no stray history entry: a later sheet still closes with one back.
    await page.click('#view [data-spend="cat:home"]');
    await page.click('#sheet [data-close]');
    await page.waitForTimeout(100);
    await page.evaluate(() => window.scrollTo(0, 0)); // the + button returns on the way up
    await page.click('#fab');
    await page.waitForTimeout(100);
    assert.ok(await sheetOpen(page), 'new sheet stays open after the earlier one closed');
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('#sheet').hidden);
    assert.equal(page.url(), url);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('"Full report" on Home jumps to this month in Reports', async () => {
  const { page, context, errors } = await openApp(data());
  try {
    await page.click('#view [data-seeall]');
    assert.equal(await page.evaluate(() => [ui.tab, ui.reportKind].join()), 'reports,month');
    assert.ok(await page.$('#where-money [data-spend="cat:home"]'));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('History shows each day with its number of entries and its total', async () => {
  const { page, context, errors } = await openApp(data());
  try {
    await page.click('.tabs button[data-tab="history"]');
    const heads = await page.$$eval('#view .day-line', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
    assert.equal(heads.length, 2);
    assert.match(heads[0], /^\w+, 2 \w+ 1 entry Out Rs [\d,]+$/, 'day 2: one expense');
    assert.match(heads[1], /3 entries Out Rs 5,000 ?In Rs 90,000$/, 'day 1: salary plus two expenses');

    // One account: the day shows that account's money in and out.
    await page.click('#view [data-histacc="cash"]');
    const cash = await page.$$eval('#view .day-line', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
    assert.equal(cash.length, 1);
    assert.match(await page.innerText('#view .days'), /−Rs 2,500/);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('a list behind a category shows each amount once, with the date in the row', async () => {
  const { page, context } = await openApp(baseData({ entries: [
    entry('expense', 5400, '2026-02-20', { accountId: 'cash', categoryId: 'groceries', method: 'cash', action: 'spend', note: 'Vegetables' }),
    entry('expense', 18500, '2026-02-03', { accountId: 'hbl', categoryId: 'groceries', method: 'pos', action: 'pos' })] }));
  const list = async by => { await page.evaluate(([b, k]) => spendDetail({ by: b, key: k, kind: 'month', anchor: new Date(2026, 1, 1) }), by); return (await page.$$eval('#sheet li', l => l.map(x => x.innerText.replace(/\s+/g, ' ').trim()))); };
  assert.deepEqual(await list(['cat', 'groceries']), ['Vegetables Fri 20 Feb · CASH −Rs 5,400', 'Groceries Tue 3 Feb · HBL −Rs 18,500']);
  assert.deepEqual((await list(['acc', 'cash'])).map(x => x.replace(/^\S+ (?=Veg)/, '')), ['Vegetables Fri 20 Feb · Groceries −Rs 5,400']);
  await context.close();
});
