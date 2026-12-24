'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown, checkScreen } = require('./helpers');

after(teardown);

const at = { beforeLoad: page => page.clock.setFixedTime(new Date('2026-12-22T10:00:00')) };
const data = () => baseData({
  people: [{ id: 'p', name: 'Bilal' }],
  entries: [
    entry('expense', 12400, '2026-12-16', { accountId: 'hbl', categoryId: 'groceries', method: 'pos', action: 'pos', note: 'Imtiaz weekly shopping' }),
    entry('expense', 9500, '2026-12-09', { accountId: 'cash', categoryId: 'groceries', method: 'cash', action: 'spend', note: 'imtiaz' }),
    entry('expense', 18700, '2026-10-19', { accountId: 'hbl', categoryId: 'dining', method: 'pos', action: 'pos', note: 'Imtiaz food court' }),
    entry('lend', 5000, '2025-03-01', { accountId: 'hbl', personId: 'p', action: 'lend' }),
    entry('income', 200000, '2026-12-01', { accountId: 'hbl', source: 'salary', action: 'salary' }),
    entry('transfer', 7000, '2026-12-02', { accountId: 'hbl', toAccountId: 'cash', method: 'atm', action: 'atm' }),
  ],
});
const open = async page => { await page.click('.tabs button[data-tab="history"]'); await page.click('[data-search]'); };
const results = page => page.$eval('#search-results', e => e.innerText.replace(/\s+/g, ' '));

test('finds entries of every month by note, person, account and amount, grouped by month', async () => {
  const { page, context, errors } = await openApp(data(), at);
  await open(page);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'search-q');
  assert.match(await results(page), /All months are searched/);
  await page.fill('#search-q', 'IMTIAZ');
  assert.match(await results(page), /Found 3 entries Total spent Rs 40,600 Dec 2026 Spent Rs 21,900 .*16 Dec.*Oct 2026 (?!Spent).*−Rs 18,700/);
  await page.fill('#search-q', 'imtiaz cash');
  assert.match(await results(page), /Found 1 entry/);
  await page.fill('#search-q', 'bilal');
  assert.match(await results(page), /Money out Rs 5,000 Mar 2025 .*−Rs 5,000/);
  await page.fill('#search-q', '12,400');
  assert.match(await results(page), /1 entry/);
  await page.fill('#search-q', 'nothing like this');
  assert.match(await results(page), /No entries match/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('filters narrow the results, show as chips, and can be removed', async () => {
  const { page, context, errors } = await openApp(data(), at);
  await open(page);
  await page.fill('#search-q', 'imtiaz');
  await page.click('[data-searchfilter]');
  await page.click('[data-key="cat"][data-v="groceries"]');
  assert.equal(await page.innerText('#sheet [type=submit]'), 'Show 2 entries');
  await page.fill('#q-min', '10000');
  assert.equal(await page.innerText('#sheet [type=submit]'), 'Show 1 entry');
  await page.click('#sheet [type=submit]');
  assert.deepEqual(await page.$$eval('[data-unfilter]', b => b.map(x => x.innerText.replace(/\s+/g, ' '))), ['🛒 Groceries ✕', 'From Rs 10,000 ✕']);
  await page.click('[data-unfilter="amount"]');
  assert.match(await results(page), /Found 2 entries/);
  for (const [key, v, n] of [['type', 'transfer', 1], ['type', 'in', 1], ['type', 'out', 4], ['dates', 'month', 4], ['dates', 'last', 0], ['dates', 'year', 5], ['acc', 'cash', 2]]) {
    assert.equal(await page.evaluate(([k, x]) => findEntries({ q: '', ...NO_FILTERS, [k]: x }).length, [key, v]), n, `${key} ${v}`);
  }
  assert.equal(await page.evaluate(() => findEntries({ q: '', ...NO_FILTERS, dates: 'own', from: '2026-10-19', to: '2026-12-01' }).length), 2);
  assert.deepEqual(errors, []);
  await context.close();
});

test('back from an entry keeps the results; the arrow and back gesture leave the search', async () => {
  const { page, context, errors } = await openApp(data(), at);
  await open(page);
  await page.fill('#search-q', 'imtiaz');
  await page.click('#search-results [data-edit]');
  await page.goBack();
  await page.waitForSelector('#sheet', { state: 'hidden' });
  assert.equal(await page.inputValue('#search-q'), 'imtiaz');
  assert.match(await results(page), /Found 3/);
  await page.goBack();
  await page.waitForSelector('.period-nav');
  await page.click('[data-search]');
  await page.click('#back');
  await page.waitForSelector('.period-nav');
  await page.waitForFunction(() => !(history.state && history.state.page));
  assert.equal(await page.innerText('#title'), 'History');
  assert.deepEqual(errors, []);
  await context.close();
});

test('deleted entries are not found, and what is typed or saved is never run as code', async () => {
  const d = data(); d.entries[0].note = '<img src=x onerror=window.hacked=1> imtiaz';
  const { page, context, errors } = await openApp(d, at);
  await open(page);
  await page.fill('#search-q', '<img src=x onerror=window.hacked=1>');
  assert.match(await results(page), /Found 1 entry/);
  await page.click('[data-searchfilter]'); await page.click('#sheet [type=submit]'); // redraws the box with the text
  assert.equal(await page.$('#view img'), null);
  await page.evaluate(() => { moveToTrash('entry', db.entries[0]); render(); });
  assert.match(await results(page), /No entries match/);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.deepEqual(errors, []);
  await context.close();
});

test('search is readable and easy to tap on a small phone', async () => {
  const { page, context } = await openApp(data(), at);
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page);
  await page.fill('#search-q', 'imtiaz'); await checkScreen(page, '#view');
  await page.click('[data-searchfilter]'); await checkScreen(page, '#sheet');
  await page.click('[data-key="cat"][data-v="groceries"]'); await page.click('#sheet [type=submit]'); await checkScreen(page, '#view');
  await context.close();
});
