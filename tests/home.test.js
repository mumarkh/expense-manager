'use strict';
// Home: the month card shows each figure once, and what is due sits in one row each.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown } = require('./helpers');

after(teardown);

const now = new Date(), pad = n => String(n).padStart(2, '0');
const first = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
const spend = (amount, categoryId) => entry('expense', amount, first, { action: 'pos', method: 'pos', accountId: 'hbl', categoryId });
const salary = amount => entry('income', amount, first, { action: 'salary', source: 'salary', accountId: 'hbl' });
const card = async entries => {
  const { page, context, errors } = await openApp(baseData({ entries }));
  await page.evaluate(() => document.querySelector('.per-day')?.remove()); // depends on today's date; tested with a fixed one in reports-savings
  const text = (await page.innerText('#month-card')).replace(/\s+/g, ' ');
  const bar = await page.$$eval('#month-card .split > div', els => els.map(e => Math.round(parseFloat(e.style.flexGrow))));
  await context.close();
  assert.deepEqual(errors, []);
  return { text, bar };
};

test('spent, income and saved each appear once, with the three biggest areas', async () => {
  const { text, bar } = await card([salary(100000), spend(20000, 'groceries'), spend(10000, 'home'), spend(6000, 'utilities'), spend(4000, 'transport')]);
  assert.match(text, /Spent so far Rs 40,000 of Rs 100,000 income Saved Rs 60,000 Biggest areas/);
  for (const v of ['40,000', '100,000', '60,000']) assert.equal(text.split(`Rs ${v}`).length, 2, `${v} appears once`);
  assert.deepEqual(bar, [40, 60]);
  assert.match(text, /Rs 20,000 50%[\s\S]*Rs 10,000 25%[\s\S]*Rs 6,000 15%/);
  assert.doesNotMatch(text, /Rs 4,000/, 'only the three biggest');
});

test('no entries, no income, more than the income, and more than you had', async () => {
  let r = await card([]);
  assert.match(r.text, /Spent so far Rs 0 No income recorded yet No expenses yet this month/);
  r = await card([spend(5000, 'home')]);
  assert.match(r.text, /Rs 5,000 No income recorded yet Rs 5,000 from earlier money/);
  assert.deepEqual(r.bar, []);
  r = await card([salary(10000), spend(15000, 'home')]);
  assert.match(r.text, /of Rs 10,000 income Rs 5,000 from earlier money/);
  assert.deepEqual(r.bar, [100], 'a full bar, never more');
  r = await card([salary(10000), spend(900000, 'home')]);
  assert.match(r.text, /Spent more than you had/);
  r = await card([salary(10000)]);
  assert.match(r.text, /Rs 0 of Rs 10,000 income Saved Rs 10,000/);
  assert.deepEqual(r.bar, [100], 'all saved');
});

test('long names stay on the screen of a small phone, and links and buttons are easy to tap', async () => {
  const long = 'Averyveryverylongshopnamewithoutanyspacesinitatallreally';
  const recurring = [{ id: 'fee', name: long.slice(0, 40), action: 'sendpay', amount: 18000, varies: false, accountId: 'hbl', categoryId: 'home', every: 'month', day: 1, remind: 0, next: first, createdAt: '2026-01-01T00:00:00Z' }];
  const { page, context, errors } = await openApp(baseData({ entries: [{ ...spend(999999999999, 'home'), note: long }], recurring }));
  await page.setViewportSize({ width: 320, height: 640 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling');
  const small = await page.$$eval('#view button', els => els.filter(b => b.offsetHeight < 48).map(b => b.textContent.trim()));
  assert.deepEqual(small, []);
  // The row opens the list; its button is the only thing that confirms the payment.
  await page.click('.due-card .entry-name');
  assert.match(await page.innerText('#title'), /Recurring entries/);
  assert.equal(await page.evaluate(() => db.entries.length), 1);
  await context.close();
  assert.deepEqual(errors, []);
});

test('an overdue bill comes above the backup reminder, one that is only coming up below it', async () => {
  for (const [next, first] of [['2026-02-10', 'due-card'], ['2026-02-27', 'backup']]) {
    const d = baseData({ entries: Array.from({ length: 30 }, (_, i) => entry('expense', 100, '2026-02-01', { accountId: 'hbl', categoryId: 'home', method: 'pos', action: 'pos', note: 'n' + i })),
      recurring: [{ id: 'r', name: 'Internet', action: 'online', amount: 4500, accountId: 'hbl', categoryId: 'utilities', every: 'month', day: Number(next.slice(8)), next, remind: 0 }] });
    const { page, context } = await openApp(d, { beforeLoad: p => p.clock.setFixedTime(new Date('2026-02-20T10:00:00')) });
    const y = async sel => (await page.locator(sel).first().boundingBox()).y;
    const due = await y('.due-card'), backup = await y('[data-backuplater]');
    assert.equal(due < backup ? 'due-card' : 'backup', first);
    await context.close();
  }
});
