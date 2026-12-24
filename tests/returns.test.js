'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown, importFile, checkScreen } = require('./helpers');

after(teardown);

const at = { beforeLoad: page => page.clock.setFixedTime(new Date('2026-12-22T10:00:00')) };
const inv = { investments: [{ id: 'i', name: 'Fund', kind: 'Mutual fund' }] };
const put = (amount, date, type = 'invest') => entry(type, amount, date, { accountId: 'hbl', investmentId: 'i', action: type, createdAt: date + 'T08:00:00Z' });
const worth = (value, date) => ({ id: 'v' + date, investmentId: 'i', date, value, createdAt: date + 'T09:00:00Z' });
const state = page => page.evaluate(() => { const s = investmentSummary(db.investments[0]); return { ...s, entries: 0, vals: 0 }; });
const near = (a, b, d = 0.1) => assert.ok(Math.abs(a - b) < d, `${a} is not about ${b}`);

test('the yearly return takes the date of every deposit and withdrawal into account', async () => {
  const { page, context } = await openApp(baseData({ ...inv, entries: [put(100000, '2024-12-20')], valuations: [worth(121000, '2026-12-20')] }), at);
  near((await state(page)).yearly, 10);
  // Half the money came in halfway: a plain +10% total is a much better year than it looks.
  const set = (entries, valuations) => page.evaluate(([e, v]) => { db.entries = e; db.valuations = v; }, [entries, valuations]);
  await set([put(50000, '2025-12-20'), put(50000, '2026-06-20')], [worth(110000, '2026-12-20')]);
  near((await state(page)).yearly, 13.6, 0.4);
  await set([put(100000, '2025-12-20'), put(110000, '2026-12-19', 'divest'), put(10000, '2026-12-19')], [worth(10000, '2026-12-20')]);
  assert.ok((await state(page)).invested <= 0 && (await state(page)).status === 'new');
  await set([put(100000, '2025-12-20')], [worth(0, '2026-12-20')]);
  assert.equal((await state(page)).status, 'losing');
  await context.close();
});

test('too early in the first 3 months, and money moved after the last value counts in what it is worth', async () => {
  const { page, context } = await openApp(baseData({ ...inv, entries: [put(100000, '2026-10-01'), put(20000, '2026-12-15')], valuations: [worth(105000, '2026-12-01')] }), at);
  const s = await state(page);
  assert.deepEqual([s.status, s.yearly, s.current, s.gain], ['early', null, 125000, 5000]);
  await context.close();
});

test('the comparison rate decides between Growing and Stagnant', async () => {
  const { page, context, errors } = await openApp(baseData({ ...inv, entries: [put(100000, '2024-12-20')], valuations: [worth(108000, '2026-11-01')] }), at);
  await page.click('.tabs button[data-tab="invest"]');
  const row = () => page.$eval('[data-inv]', e => e.innerText.replace(/\s+/g, ' '));
  assert.match(await row(), /\+4\.2% a year · value 51 days old.*Growing/);
  await page.click('[data-comparerate]');
  await page.fill('#r-rate', '200'); await page.click('#sheet [type=submit]');
  assert.equal(await page.isVisible('#sheet'), true);
  await page.fill('#r-rate', '10%'); await page.click('#sheet [type=submit]');
  assert.match(await row(), /Stagnant/);
  assert.match(await page.innerText('.compare-rate'), /10% a year/);
  await page.click('[data-inv]');
  const sheet = await page.innerText('#sheet');
  assert.match(sheet, /\+4\.2%/); assert.match(sheet, /Your comparison rate is 10%/); assert.match(sheet, /Value last updated 51 days ago/);
  await page.fill('#v-amt', '90000'); await page.click('#sheet [form=val-form]');
  assert.match(await page.innerText('#sheet .badge'), /Losing/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the monthly statement judges by the same rule, as at the end of that month', async () => {
  const { page, context } = await openApp(baseData({ ...inv, entries: [put(100000, '2025-10-31')], valuations: [worth(112000, '2026-10-31'), worth(50000, '2026-12-10')] }), at);
  const [i] = await page.evaluate(() => monthStatement('2026-11').investments);
  assert.deepEqual([i.value, i.status, Math.round(i.yearly)], [112000, 'growing', 12]);
  assert.match(await page.evaluate(() => statementHtml(statementLayout(monthStatement('2026-11')))), /\+12% a year, Growing/);
  await context.close();
});

test('a bad comparison rate in a backup is dropped', async () => {
  const { page, context } = await openApp(baseData(), at);
  for (const rate of ['<b>', -1, 1e9, {}]) {
    const d = baseData(); d.settings.compareRate = rate;
    assert.equal(await page.evaluate(x => Store.normalize(x).settings.compareRate, d), undefined);
  }
  await context.close();
});

test('the return is readable and easy to tap on a small phone', async () => {
  const { page, context } = await openApp(baseData({ ...inv, entries: [put(100000, '2024-12-20')], valuations: [worth(108000, '2026-11-01')] }), at);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.click('.tabs button[data-tab="invest"]'); await checkScreen(page, '#view');
  await page.evaluate(() => investmentDetail('i')); await checkScreen(page, '#sheet');
  await page.evaluate(() => compareRateForm()); await checkScreen(page, '#sheet');
  await context.close();
});
