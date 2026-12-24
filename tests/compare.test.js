'use strict';
// Reports > Spending compared: this period next to the one before, on a fair (same days) basis.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown } = require('./helpers');

after(teardown);

const NOW = '2026-05-10T12:00:00';
const beforeLoad = page => page.clock.setFixedTime(new Date(NOW));
const buy = (amount, date, categoryId) => entry('expense', amount, date, { action: 'pos', method: 'pos', accountId: 'hbl', categoryId });
const flat = s => s.replace(/\s+/g, ' ');

async function report(entries, kind, { openingDate = '2024-01-01', anchor } = {}) {
  const data = baseData({ entries });
  data.settings.openingDate = openingDate;
  const app = await openApp(data, { beforeLoad });
  await app.page.evaluate(([k, a]) => { ui.tab = 'reports'; ui.reportView = 'compared'; ui.reportKind = k; if (a) ui.reportAnchor = parseDate(a); render(); }, [kind, anchor]);
  app.card = async () => flat(await app.page.textContent('#spend-compare'));
  app.values = () => app.page.$$eval('.cmp-col', c => c.map(x => [...x.querySelectorAll('.cmp-label,.cmp-val')].map(v => v.textContent)));
  return app;
}

const twoMonths = () => [
  buy(1000, '2026-04-02', 'groceries'), buy(3000, '2026-04-10', 'home'), buy(50000, '2026-04-25', 'home'),
  buy(5500, '2026-05-02', 'groceries'), buy(500, '2026-05-09', 'home'),
];

test('A running month is compared with the same days of the month before', async () => {
  const { page, context, errors, card, values } = await report(twoMonths(), 'month');
  try {
    const text = await card();
    assert.match(text, /Rs 2,000 more/);
    assert.match(text, /Rs 6,000 up to 10 May, against Rs 4,000 by 10 Apr/);
    assert.match(text, /Average per day\s*Rs 600\s*was Rs 400/);
    assert.deepEqual(await values(), [['1–7', '5.5K', '1K'], ['8–14', '500', '3K'], ['15–21', '·', '0'], ['22–28', '·', '50K'], ['29–31', '·', '0']]);
    const movers = await page.$$eval('#spend-compare li .amt', a => a.map(x => x.textContent));
    assert.deepEqual(movers, ['+Rs 4,500', '−Rs 2,500'], 'biggest change first; the later Rs 50,000 in April is left out');
    await page.click('[data-repview="spending"]');
    assert.match(flat(await page.innerText('#where-money')), /▲ Rs 2,000 more than by 10 Apr/, 'the Spending tab says the same');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('Tapping a bar shows its amounts, and changing the period clears the choice', async () => {
  const { page, context, errors } = await report(twoMonths(), 'month');
  try {
    assert.match(flat(await page.textContent('.cmp-detail')), /8–14 May/, 'starts on the current block');
    await page.click('[data-bar="0"]');
    assert.match(flat(await page.textContent('.cmp-detail')), /1–7 May ?Rs 5,500 .*1–7 Apr ?Rs 1,000 .*Rs 4,500 more .*Groceries, Rs 5,500/);
    await page.click('[data-rep="-1"]');
    assert.match(flat(await page.textContent('.cmp-detail')), /22–28 Apr/, 'a finished month starts on its highest block');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('A month from before tracking was complete gets no total comparison', async () => {
  const { page, context, card } = await report([buy(3000, '2026-04-21', 'home'), buy(6000, '2026-05-02', 'home')], 'month', { openingDate: '2026-04-21' });
  try {
    const text = await card();
    assert.match(text, /You started tracking on 21 Apr/);
    assert.match(text, /April: Rs 300/, 'April is averaged over its 10 tracked days');
    assert.doesNotMatch(text, /What changed most|against/);
    assert.doesNotMatch(await page.textContent('#view'), /% vs/);
  } finally { await context.close(); }
});

test('Finished months, weeks and years line up, including February and an empty period', async () => {
  const entries = [buy(700, '2026-01-31', 'home'), buy(300, '2026-02-28', 'home'), buy(200, '2025-02-10', 'home'), buy(900, '2025-08-10', 'home'), buy(80, '2026-05-01', 'home'), buy(60, '2026-05-08', 'home')];
  const { page, context, errors, card, values } = await report(entries, 'month', { anchor: '2026-02-15' });
  try {
    assert.match(await card(), /Rs 400 less/);
    assert.deepEqual((await values()).at(-1), ['29–31', '0', '700']);
    const show = (k, a) => page.evaluate(([k, a]) => { ui.reportKind = k; ui.reportAnchor = parseDate(a); render(); }, [k, a]);
    await show('week', '2026-05-10');
    assert.match(await card(), /Rs 20 less/);
    assert.equal((await values()).length, 7);
    await show('year', '2026-05-10');
    assert.match(await card(), /Rs 1,140 up to 10 May, against Rs 200 by 10 May/);
    assert.equal((await values()).length, 12);
    await show('month', '2024-06-01');
    assert.match(await card(), /No expenses in this period/);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('The year view shows large amounts in thousands so twelve columns fit', async () => {
  const { page, context, values } = await report([buy(141200, '2026-01-05', 'home'), buy(2500, '2026-02-05', 'home')], 'year');
  try {
    assert.deepEqual((await values()).slice(0, 3), [['J', '141'], ['F', '2.5'], ['M', '0']]);
    assert.match(await page.textContent('#spend-compare'), /Rs, in thousands/);
  } finally { await context.close(); }
});

test('Short amounts round into the right unit', async () => {
  const { page, context } = await openApp(baseData());
  try {
    assert.deepEqual(await page.evaluate(() => [0, 999, 1000, 1250, 9960, 84300, 999600, 1500000, 2e9].map(shortMoney)),
      ['0', '999', '1K', '1.3K', '10K', '84K', '1M', '1.5M', '2B']);
  } finally { await context.close(); }
});
