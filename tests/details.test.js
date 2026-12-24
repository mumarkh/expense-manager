'use strict';
// Committee, person and investment pages, the forms behind them, and the rules every screen follows.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown } = require('./helpers');

after(teardown);

const beforeLoad = page => page.clock.setFixedTime(new Date('2026-05-10T12:00:00'));
const at = '2026-05-01T00:00:00Z';
const data = (more = {}) => ({ ...baseData({
  entries: [
    entry('committee_pay', 1000, '2026-03-05', { id: 'c-1', action: 'cpay', accountId: 'hbl', committeeId: 'c1' }),
    entry('committee_pay', 1000, '2026-04-05', { id: 'c-2', action: 'cpay', accountId: 'hbl', committeeId: 'c1' }),
    entry('lend', 6000, '2026-04-01', { id: 'l-1', action: 'lend', accountId: 'hbl', personId: 'p1' }),
    entry('repay', 1500, '2026-04-20', { id: 'l-2', action: 'repay', accountId: 'hbl', personId: 'p1' }),
    entry('invest', 50000, '2026-04-02', { id: 'i-1', action: 'invest', accountId: 'hbl', investmentId: 'i1' }),
    entry('expense', 900, '2026-05-02', { id: 'e-1', action: 'pos', method: 'pos', accountId: 'hbl', categoryId: 'home' }),
  ],
  people: [{ id: 'p1', name: 'Ali' }],
  committees: [{ id: 'c1', name: 'Office', installment: 1000, months: 4, payoutTurn: 3, startMonth: '2026-03' }],
  investments: [{ id: 'i1', name: 'Gold', kind: 'Gold', createdAt: at }],
  valuations: [{ id: 'v1', investmentId: 'i1', date: '2026-05-01', value: 55000, createdAt: at }],
  recurring: [{ id: 'r1', name: 'Rent', action: 'sendpay', amount: 100, varies: false, accountId: 'hbl', categoryId: 'home', every: 'month', day: 5, remind: 0, next: '2026-06-05', createdAt: at }],
  ...more }) });
const open = async (tab = 'invest', d = data()) => {
  const app = await openApp(d, { beforeLoad });
  await app.page.click(`.tabs button[data-tab="${tab}"]`);
  app.sheet = async () => (await app.page.innerText('#sheet')).replace(/\s+/g, ' ');
  return app;
};

test('a committee page leads with your money in it, and numbers the installments', async () => {
  const { page, context, errors, sheet } = await open();
  await page.click('[data-com]');
  assert.match(await sheet(), /Your money in it Rs 2,000 2 of 4 installments paid Rs 1,000 a month Payout, turn 3 Rs 4,000 May 2026/);
  assert.match(await sheet(), /Installment 2 HBL · 5 Apr −Rs 1,000 .*Installment 1 HBL · 5 Mar −Rs 1,000/);
  await page.click('[data-act="cpayout"]');
  await page.click('#sheet button[type=submit]');
  assert.match(await sheet(), /Still to pay back Rs 2,000 .*Payout received Rs 4,000/);
  await context.close();
  assert.deepEqual(errors, []);
});

test('a person page leads with what they owe, and the likely next step comes first', async () => {
  const { page, context, errors, sheet } = await open();
  await page.click('[data-person]');
  assert.match(await sheet(), /Owes you Rs 4,500 Returned Rs 1,500 of Rs 6,000/);
  assert.equal(await page.$eval('.sheet-foot .btn:not(.secondary)', b => b.dataset.act), 'repay');
  await page.click('[data-writeoff]');
  assert.match(await sheet(), /Owes you Rs 0 .*Written off Rs 4,500/);
  assert.equal(await page.$eval('.sheet-foot .btn:not(.secondary)', b => b.dataset.act), 'lend');
  await context.close();
  assert.deepEqual(errors, []);
});

test('an investment page leads with its worth, and updates it from the button that stays in view', async () => {
  const { page, context, errors, sheet } = await open();
  await page.click('[data-inv]');
  assert.match(await sheet(), /Worth now Rs 55,000 Put in Rs 50,000 · Gold Gain Rs 5,000 \(\+10%\) Growing/);
  await page.fill('#v-amt', '40000');
  await page.click('.sheet-foot [type=submit]');
  assert.match(await sheet(), /Worth now Rs 40,000 .*Loss Rs 10,000 \([-−]20%\) Losing/);
  await context.close();
  assert.deepEqual(errors, []);
});

test('a new recurring entry asks for a category instead of guessing one', async () => {
  const { page, context, errors } = await open('home', data());
  await page.evaluate(() => recurringForm());
  await page.fill('#r-name', 'Milk'); await page.fill('#r-amount', '900');
  await page.click('#sheet button[type=submit]');
  assert.match(await page.innerText('#toast'), /Choose a category/);
  await page.click('[data-open=category]');
  await page.click('[data-set=categoryId][data-v=groceries]');
  assert.equal(await page.inputValue('#r-name'), 'Milk', 'what was typed stays');
  await page.click('#sheet button[type=submit]');
  assert.equal(await page.evaluate(() => db.recurring.at(-1).categoryId), 'groceries');
  await context.close();
  assert.deepEqual(errors, []);
});

test('the + button steps aside while scrolling down and returns on the way up', async () => {
  const many = Array.from({ length: 40 }, (_, i) => entry('expense', 10 + i, '2026-05-0' + (1 + (i % 9)), { accountId: 'hbl', categoryId: 'home' }));
  const { page, context, errors } = await open('history', data({ entries: many }));
  await page.setViewportSize({ width: 360, height: 700 });
  const away = () => page.$eval('#fab', b => b.classList.contains('away'));
  assert.equal(await away(), false);
  await page.mouse.move(180, 400);
  await page.mouse.wheel(0, 600);
  await page.waitForFunction(() => document.querySelector('#fab').classList.contains('away'));
  await page.mouse.wheel(0, -200);
  await page.waitForFunction(() => !document.querySelector('#fab').classList.contains('away'));
  await page.mouse.wheel(0, 400);
  await page.waitForFunction(() => document.querySelector('#fab').classList.contains('away'));
  await page.click('.tabs button[data-tab="home"]');
  assert.equal(await away(), false, 'back on a new screen');
  await context.close();
  assert.deepEqual(errors, []);
});

test('rows that open something are buttons for screen readers and the keyboard', async () => {
  const { page, context, errors } = await open('history');
  await page.focus('[data-edit="e-1"]');
  assert.equal(await page.getAttribute('[data-edit="e-1"]', 'role'), 'button');
  await page.keyboard.press('Enter');
  assert.match(await page.innerText('#sheet h3'), /Edit entry/);
  await context.close();
  assert.deepEqual(errors, []);
});

test('on every screen: nothing smaller than 12 pixels, everything tapped at least 44 high, no sideways scrolling', async () => {
  const { page, context, errors } = await open('home');
  await page.setViewportSize({ width: 320, height: 640 });
  // Phones differ in how tall their font is, so heights must not depend on it.
  await page.evaluate(() => { const tight = new CSSStyleSheet(); tight.replaceSync('* { line-height: 1 !important; }'); document.adoptedStyleSheets = [tight]; });
  const check = async (where, root) => {
    const bad = await page.evaluate(sel => {
      const out = [], el = document.querySelector(sel), seen = x => x.getClientRects().length > 0;
      for (const x of el.querySelectorAll('*')) {
        if (!seen(x)) continue;
        if ([...x.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(x).fontSize) < 12) out.push('small text: ' + x.textContent.trim().slice(0, 30));
        if (x.matches('button:not(.swatch):not(.icon-opt), li[role=button]') && Math.round(x.getBoundingClientRect().height) < 44) out.push(`low (${Math.round(x.getBoundingClientRect().height)}): ${x.textContent.trim().slice(0, 30)}`);
      }
      if (el.scrollWidth > el.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth) out.push('scrolls sideways');
      return [...new Set(out)];
    }, root);
    assert.deepEqual(bad, [], where);
  };
  for (const tab of ['home', 'history', 'reports', 'invest', 'settings']) {
    await page.click(`.tabs button[data-tab="${tab}"]`);
    await check(tab, '#view');
    if (tab === 'reports') for (const v of ['compared', 'savings']) { await page.click(`[data-repview="${v}"]`); await check(v, '#view'); }
  }
  await check('tabs', '.tabs');
  for (const page_ of ['accounts', 'categories', 'backup', 'statement', 'app']) { await page.evaluate(p => openSettingsPage(p), page_); await check(page_, '#view'); }
  const sheets = { entry: 'entryForm(null)', edit: 'entryForm(db.entries[0])', person: "personDetail('p1')", committee: "committeeDetail('c1')", investment: "investmentDetail('i1')",
    account: 'accountForm(db.accounts[0])', category: 'categoryForm(db.categories[0])', 'committee form': 'committeeForm(db.committees[0])', 'investment form': 'investmentForm()',
    'recurring list': 'recurringList()', recurring: 'recurringForm(db.recurring[0])', confirm: "recurringConfirm('r1')", spending: "spendDetail({ by: 'cat', key: 'home', kind: 'year', anchor: new Date() })", statement: 'statementForm()', setup: 'setupForm(false)' };
  for (const [name, call] of Object.entries(sheets)) {
    await page.evaluate(call); await check(name, '#sheet');
  }
  await context.close();
  assert.deepEqual(errors, []);
});
