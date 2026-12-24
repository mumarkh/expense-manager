'use strict';
// The app must stay quick after years of use: 10,000 entries is about nine a day for three years.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown } = require('./helpers');

after(teardown);

const MOST_MS = 400; // a screen should be ready well within this, even on a slow test machine

test('every screen opens quickly with 10,000 entries', async () => {
  const cats = ['home', 'groceries', 'dining', 'transport'];
  const entries = Array.from({ length: 10000 }, (_, i) => entry('expense', 100 + i % 900, new Date(Date.UTC(2024, 0, 1 + i % 1080)).toISOString().slice(0, 10),
    { id: 'x' + i, accountId: 'hbl', categoryId: cats[i % 4], method: 'pos', action: 'pos', note: i % 3 ? 'Shop ' + i % 50 : '' }));
  const { page, context, errors } = await openApp(baseData({ entries }));
  const times = await page.evaluate(() => {
    const out = {}, time = (name, f) => { f(); const t = performance.now(); f(); out[name] = Math.round(performance.now() - t); };
    for (const tab of Object.keys(VIEWS)) time(tab, () => { ui.tab = tab; render(); });
    time('save', persist);
    return out;
  });
  for (const [name, ms] of Object.entries(times)) assert.ok(ms < MOST_MS, `${name} took ${ms} ms`);
  console.log(JSON.stringify(times));
  assert.deepEqual(errors, []);
  await context.close();
});
