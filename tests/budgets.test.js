'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, openNewEntry, baseData, entry, teardown, checkScreen, importFile } = require('./helpers');

after(teardown);

const at = { beforeLoad: page => page.clock.setFixedTime(new Date('2026-12-22T10:00:00')) };
const spend = (amount, date, categoryId) => entry('expense', amount, date, { accountId: 'hbl', categoryId, method: 'pos', action: 'pos' });
const salary = (amount, date) => entry('income', amount, date, { accountId: 'hbl', source: 'salary', action: 'salary' });
const budgets = { target: 50000, limits: [{ categoryId: 'groceries', amount: 40000 }, { categoryId: 'dining', amount: 10000 }, { categoryId: 'transport', amount: 20000 }] };
const text = (page, sel) => page.$eval(sel, e => e.innerText.replace(/\s+/g, ' '));
const openBudgets = page => page.click('#budget-card [data-budgetopen]');

test('Home shows what can still be spent, with limits that are over first', async () => {
  const { page, context, errors } = await openApp(baseData({ budgets, entries: [salary(180000, '2026-12-01'), spend(32000, '2026-12-05', 'groceries'), spend(11200, '2026-12-06', 'dining'),
    spend(5000, '2026-12-07', 'transport'), spend(9999, '2026-11-07', 'transport')] }), at);
  assert.match(await text(page, '#budget-card'), /^ ?🎯 December budgets 1 over limit, 1 nearly used Rs 81,800 left to spend ?$/, 'one line until opened');
  assert.deepEqual(await page.evaluate(() => { const b = budgetStatus('2026-12').limits; return [b.slice(0, 1), b.slice(1), b.slice(2), []].map(limitsInBrief); }),
    ['<span class="bad">Dining &amp; outings over limit</span>', 'Groceries nearly used', 'All within limits', '']);
  assert.ok(await page.$eval('#budget-card', c => c.offsetHeight < 110 && !c.nextElementSibling), 'small, and last on Home');
  await openBudgets(page);
  const card = await text(page, '#budget-card');
  assert.match(card, /December budgets 9 days to go/);
  assert.equal(card.match(/81,800/g).length, 1, 'each figure once');
  assert.match(card, /You can still spend Rs 81,800 and reach your savings target of Rs 50,000/);
  assert.match(card, /Dining & outings Rs 1,200 over.*Groceries Rs 8,000 left.*Transport & fuel Rs 15,000 left/);
  assert.deepEqual(await page.$$eval('.budget-bar', b => b.map(x => x.className.split(' ').pop())), ['over', 'near', 'ok']);
  await page.click('#budget-card [data-spend]');
  assert.match(await text(page, '#sheet'), /Dining & outings/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('before the salary comes in, last month\'s income is used and named', async () => {
  const { page, context } = await openApp(baseData({ budgets: { target: 50000, limits: [] }, entries: [salary(100000, '2026-11-30'), spend(60000, '2026-12-02', 'home')] }), at);
  assert.match(await text(page, '#budget-card'), /By Nov 2026 income Rs 10,000 short of target/);
  await openBudgets(page);
  const card = await text(page, '#budget-card');
  assert.match(card, /Short of your savings target by Rs 10,000/);
  assert.match(card, /Based on your Nov 2026 income/);
  await page.evaluate(() => { db.entries = []; render(); });
  assert.match(await text(page, '#budget-card'), /Add your income/);
  await page.focus('#budget-card .tap-in');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter'); // the line keeps the focus, so the keyboard can open and close it
  assert.match(await text(page, '#budget-card'), /December budgets No income yet ?$/);
  await context.close();
});

test('budgets are set from Settings, with the usual spending of the last 3 full months', async () => {
  const { page, context, errors } = await openApp(baseData({ entries: [spend(9000, '2026-09-10', 'groceries'), spend(3000, '2026-11-10', 'groceries'), spend(500, '2026-12-10', 'groceries')] }), at);
  assert.equal(await page.$('#budget-card'), null, 'nothing on Home until something is set');
  await page.click('.tabs button[data-tab="settings"]');
  assert.match(await text(page, '[data-page="budgets"]'), /Budgets None/);
  await page.click('[data-page="budgets"]');
  assert.match(await text(page, '.budget-row'), /Groceries Usually Rs 4,000/);
  await page.fill('[data-limit="groceries"]', '12x');
  await page.click('.page-foot [type=submit]');
  assert.equal(await page.isVisible('.page-foot'), true, 'a bad amount is not saved');
  await page.fill('[data-limit="groceries"]', '5,000');
  await page.fill('#b-target', '20000');
  await page.click('#view [type=submit]');
  assert.deepEqual(await page.evaluate(() => db.budgets), { target: 20000, limits: [{ categoryId: 'groceries', amount: 5000 }] });
  assert.match(await text(page, '[data-page="budgets"]'), /2 set/);
  await page.reload(); await page.waitForSelector('#budget-card');
  await openBudgets(page);
  await page.click('[data-page="budgets"]');
  assert.equal(await page.inputValue('[data-limit="groceries"]'), '5,000');
  await page.fill('[data-limit="groceries"]', '0'); await page.fill('#b-target', '');
  await page.click('#view [type=submit]');
  assert.equal(await page.isVisible('.month-card, .money-card'), true, 'opened from Home, so back on Home');
  assert.equal(await page.$('#budget-card'), null);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the Budgets screen adds up the limits as they are typed, next to their heading', async () => {
  const { page, context, errors } = await openApp(baseData({ budgets, entries: [salary(130000, '2026-12-01')] }), at);
  const head = () => text(page, '.limits-head');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => openSettingsPage('budgets'));
  assert.match(await head(), /^Most to spend in a month Rs 70,000$/);
  await page.fill('[data-limit="home"]', '15000'); assert.match(await head(), /Rs 85,000$/);
  await page.fill('#b-target', '1'); assert.match(await head(), /Rs 85,000$/, 'the savings target is not a limit');
  await page.fill('[data-limit="home"]', '12x'); assert.match(await head(), /Rs 70,000$/, 'what is not an amount is not counted');
  await page.fill('[data-limit="home"]', ''); assert.match(await head(), /Rs 70,000$/);
  await checkScreen(page, '#view');
  // Short, as with the keyboard open: the total stays in view, and the box typed in is clear of it and of Save.
  await page.setViewportSize({ width: 320, height: 380 });
  await page.waitForFunction(() => !document.querySelector('#view').getAnimations({ subtree: true }).length); // the page slides in
  const ids = await page.$$eval('[data-limit]', els => els.map(e => e.id));
  for (const id of [...ids, ...ids.slice().reverse()]) {
    const ok = await page.evaluate(x => {
      const e = document.getElementById(x), box = s => document.querySelector(s).getBoundingClientRect();
      e.focus(); e.scrollIntoView({ block: 'nearest' });
      const r = e.getBoundingClientRect(), h = box('.limits-head');
      return r.top >= h.bottom - 1 && r.bottom <= box('.page-foot').top + 1 && h.top >= box('.topbar').bottom - 1 && (scrollY < 200 || h.top <= box('.topbar').bottom + 1);
    }, id);
    assert.ok(ok, `${id} ${await page.evaluate(x => JSON.stringify(['#' + x, '.topbar', '.limits-head', '.page-foot'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top, r.bottom]; })), id)}`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('below the amount to save, the Budgets screen says how much there is to plan with', async () => {
  const { page, context, errors } = await openApp(baseData({ entries: [salary(180000, '2026-12-01')] }), at);
  const plan = async save => { await page.fill('#b-target', save); return (await text(page, '#b-plan')).trim(); };
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => openSettingsPage('budgets'));
  assert.equal(await text(page, '#b-plan'), '', 'nothing until an amount to save is typed');
  assert.equal(await plan('50000'), 'Plan your budget in Rs 130,000 Dec 2026 income Rs 180,000, less savings');
  await checkScreen(page, '#view');
  assert.match(await plan('180000'), /Plan your budget in Rs 0 /);
  assert.equal(await plan('200000'), 'This is Rs 20,000 more than your Dec 2026 income.');
  assert.equal(await plan('5x'), '');
  const reopen = date => page.evaluate(d => { if (d) db.entries[0].date = d; else db.entries = []; pageTyped = false; leaveSettingsPage(); openSettingsPage('budgets'); }, date);
  await reopen('2026-11-30');
  assert.match(await plan('50000'), /Rs 130,000 Nov 2026 income/, 'last month\'s income until this month has one');
  await reopen('');
  assert.equal(await plan('50000'), 'Add your income to see how much you can plan with.');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a new entry warns before going over, and can still be added', async () => {
  const { page, context, errors } = await openApp(baseData({ budgets, entries: [spend(32000, '2026-12-05', 'groceries')], settings: { openingDate: '2026-01-01', setupDone: true, welcomeSeen: true, lastAccount: 'hbl' } }), at);
  await openNewEntry(page);
  await page.evaluate(() => { closeSheet(); entryForm(null, { action: 'pos', categoryId: 'groceries' }); });
  await page.waitForFunction(() => document.activeElement?.id === 'f-amount');
  await page.fill('#f-amount', '1000');
  assert.match(await text(page, '#f-budget'), /Rs 7,000 would be left/);
  await page.fill('#f-amount', '9500');
  assert.match(await text(page, '#f-budget'), /This goes Rs 1,500 over your Groceries budget Rs 8,000 was left for December\. You can still add it\./);
  await page.click('#sheet [type=submit]');
  assert.equal(await page.evaluate(() => db.entries.length), 2);
  // Editing it does not count it twice.
  assert.match(await page.evaluate(() => budgetNote({ ...db.entries[1], amount: '8000' })), /Rs 0 would be left/);
  assert.equal(await page.evaluate(() => budgetNote({ categoryId: 'home', amount: '1', date: '2026-12-01' })), '');
  assert.deepEqual(errors, []);
  await context.close();
});

test('bad budgets in a backup are dropped, and a deleted category takes its limit out until restored', async () => {
  const { page, context, errors } = await openApp(baseData(), at);
  await importFile(page, baseData({ budgets: { target: -5, limits: [{ categoryId: 'groceries', amount: 'x' }, { categoryId: 'dining', amount: 5 }, { categoryId: 'dining', amount: 9 }, 7, { categoryId: '<img src=x>', amount: 9 }] } }));
  assert.deepEqual(await page.evaluate(() => [db.budgets.target, db.budgets.limits.length, liveLimits().length]), [0, 2, 1]);
  await page.evaluate(() => { moveToTrash('category', catById('dining'), { moved: [] }); render(); });
  assert.equal(await page.evaluate(() => hasBudgets()), false);
  await page.evaluate(() => { restoreFromTrash(db.trash[0]); render(); });
  assert.equal(await page.evaluate(() => liveLimits()[0].amount), 5);
  assert.deepEqual(errors, []);
  await context.close();
});

test('budgets are readable and easy to tap on a small phone', async () => {
  const { page, context } = await openApp(baseData({ budgets: { target: 50000, limits: [{ categoryId: 'groceries', amount: 40000 }] }, entries: [entry('expense', 45000, '2026-12-05', { accountId: 'hbl', categoryId: 'groceries', method: 'pos', action: 'pos' })] }),
    { beforeLoad: p => p.clock.setFixedTime(new Date('2026-12-22T10:00:00')) });
  await page.setViewportSize({ width: 320, height: 640 });
  await checkScreen(page, '#view');
  await openBudgets(page); await checkScreen(page, '#view');
  await page.evaluate(() => budgetForm()); await checkScreen(page, '#sheet');
  await page.evaluate(() => entryForm(null, { action: 'pos', categoryId: 'groceries', amount: '500' })); await checkScreen(page, '#sheet');
  await context.close();
});
