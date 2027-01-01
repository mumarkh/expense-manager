'use strict';
// Settings: a short list of rows with their current state, and a page behind each longer subject.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, openSettings, teardown } = require('./helpers');

after(teardown);

const title = page => page.textContent('#title');
const PAGES = { accounts: 'Accounts', categories: 'Expense categories', budgets: 'Budgets', recurring: 'Recurring entries', backup: 'Backup', statement: 'Monthly statement',
  trash: 'Recently deleted', wipe: 'Delete all data', theme: 'App theme', app: 'Install on your phone' };

test('the list fits a common phone without scrolling, and shows the state of each subject', async () => {
  const { page, context, errors } = await openApp(baseData());
  await page.setViewportSize({ width: 360, height: 780 });
  await page.click('.tabs button[data-tab="settings"]');
  assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), 'no scrolling');
  assert.equal(await page.isVisible('#fab'), false, 'the + button does not cover a row');
  const rows = (await page.$$eval('.set-row', r => r.map(x => x.innerText.replace(/\s+/g, ' ')))).join('\n');
  for (const want of [/Accounts 2 ›/, /Backup None yet ›/, /Monthly statement Off ›/, /Recently deleted Empty ›/, /App theme Classic ›/, /Delete all data/]) assert.match(rows, want);
  await page.click('.tabs button[data-tab="home"]');
  assert.equal(await page.isVisible('#fab'), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test('every row opens the same way: a page with a back arrow, never a sheet', async () => {
  const { page, context, errors } = await openApp(baseData());
  await page.click('.tabs button[data-tab="settings"]');
  const names = await page.$$eval('.set-row', rows => rows.map(r => r.dataset.page));
  assert.deepEqual([...names].sort(), Object.keys(PAGES).sort());
  for (const name of names) {
    await openSettings(page, name);
    assert.equal(await page.isVisible('#sheet'), false, name);
    assert.equal(await page.isVisible('#back'), true, name);
    assert.deepEqual([await title(page), await page.textContent('#subtitle')], [PAGES[name], 'Settings']);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('a page opened from Home goes back to the same place on Home', async () => {
  const { page, context, errors } = await openApp(baseData({ budgets: { target: 5000, limits: [] } }));
  await page.setViewportSize({ width: 360, height: 400 });
  await page.click('#budget-card [data-budgetopen]');
  for (const back of [() => page.click('#back'), () => page.goBack()]) {
    await page.click('#budget-card [data-page="budgets"]');
    assert.equal(await title(page), 'Budgets');
    assert.equal(await page.getAttribute('#back', 'aria-label'), 'Back to Home');
    const y = await page.evaluate(() => ui.pageScroll); // where Home was when the button was tapped
    assert.ok(y > 0);
    await back();
    await page.waitForSelector('#budget-card');
    await page.waitForFunction(at => Math.abs(scrollY - at) < 2, y);
    await page.waitForFunction(() => !(history.state && history.state.page));
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('typed budgets survive a background refresh, and leaving asks first', async () => {
  const { page, context, dialogs } = await openApp(baseData(), { autoAccept: false });
  await openSettings(page, 'budgets');
  await page.fill('#b-target', '20000');
  await page.evaluate(() => render());
  assert.equal(await page.inputValue('#b-target'), '20,000');
  for (const leave of [() => page.click('#back'), () => page.click('.tabs button[data-tab="home"]'), () => page.goBack()]) {
    const n = dialogs.length;
    await leave();
    await page.waitForTimeout(50);
    assert.equal(dialogs.length, n + 1); assert.match(dialogs[n], /Leave without saving/);
    assert.equal(await page.inputValue('#b-target'), '20,000');
  }
  await page.click('.page-foot [type=submit]');
  assert.equal(await title(page), 'Settings');
  assert.equal(await page.evaluate(() => db.budgets.target), 20000);
  await openSettings(page, 'budgets'); await page.click('#back');
  assert.equal(dialogs.length, 3, 'nothing typed, nothing asked');
  await context.close();
});

test('every page opens, and the arrow, the phone back gesture and the tab return to the list', async () => {
  const { page, context, errors } = await openApp(baseData());
  const list = () => page.waitForFunction(() => document.querySelector('#title').textContent === 'Settings' && document.querySelector('.set-row'));
  const backs = [() => page.click('#back'), () => page.goBack(), () => page.click('.tabs button[data-tab="settings"]')];
  for (const [name, heading] of Object.entries(PAGES)) for (const back of backs) {
    await openSettings(page, name);
    assert.equal(await title(page), heading);
    await back(); await list();
    assert.equal(await page.isVisible('#back'), false);
    await page.waitForFunction(() => !(history.state && history.state.page));
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('back closes a form first, then its page; another tab leaves the page', async () => {
  const { page, context, errors } = await openApp(baseData());
  await openSettings(page, 'accounts');
  await page.click('[data-acct="hbl"]');
  await page.goBack();
  await page.waitForSelector('#sheet', { state: 'hidden' });
  assert.equal(await title(page), 'Accounts');
  await page.click('[data-acct="hbl"]');
  await page.click('#sheet [data-close]'); // closed in code: the page must still own one back step
  await page.waitForFunction(() => history.state && history.state.page);
  await page.goBack();
  await page.waitForSelector('.set-row');

  await openSettings(page, 'categories');
  await page.click('.tabs button[data-tab="history"]');
  assert.equal(await title(page), 'History');
  await page.click('.tabs button[data-tab="settings"]');
  assert.equal(await title(page), 'Settings');
  assert.deepEqual(errors, []);
  await context.close();
});

test('balances on the accounts page follow the eye', async () => {
  const { page, context } = await openApp(baseData());
  await openSettings(page, 'accounts');
  assert.doesNotMatch(await page.innerText('#view'), /100,000/);
  await page.click('#eye-all');
  assert.match(await page.innerText('#view'), /100,000/);
  await context.close();
});

test('Android back button: form, then page, then Home, then out', async () => {
  const { page, context, errors } = await openApp(baseData(), { beforeLoad: p => p.addInitScript(() => {
    window.Capacitor = { isNativePlatform: () => true, Plugins: { App: {
      addListener: (name, f) => { if (name === 'backButton') window.__back = f; }, exitApp: () => { window.__left = true; } } } };
  }) });
  const back = async () => { await page.evaluate(() => window.__back()); await page.waitForTimeout(50); };
  await openSettings(page, 'accounts');
  await page.click('[data-acct="hbl"]');
  await back();
  assert.equal(await page.isVisible('#sheet'), false); assert.equal(await title(page), 'Accounts');
  await back(); assert.equal(await title(page), 'Settings');
  await back(); assert.ok(await page.isVisible('.money-card'));
  assert.equal(await page.evaluate(() => window.__left), undefined);
  await back(); assert.equal(await page.evaluate(() => window.__left), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test('starting balances are named after the day tracking started, and today only on the first run', async () => {
  const { page, context, errors } = await openApp(baseData({ entries: [entry('expense', 30000, '2026-02-01', { accountId: 'hbl', categoryId: 'home', method: 'pos', action: 'pos' })] }));
  await openSettings(page, 'accounts'); await page.click('[data-setup]');
  const labels = () => page.$$eval('#sheet [data-asof]', l => l.map(x => x.textContent));
  assert.deepEqual(await labels(), ['On 1 Jan 2026', 'On 1 Jan 2026']);
  assert.match(await page.innerText('#sheet'), /Today's balance is worked out from your entries/);
  assert.equal(await page.inputValue('#sheet [data-k="opening"]'), '100,000', 'the starting balance, not the 70,000 there now');
  await page.fill('#s-date', '2026-01-15');
  assert.equal((await labels())[0], 'On 15 Jan 2026');
  await page.click('#sheet [type=submit]');
  assert.equal(await page.evaluate(() => accountBalance('hbl')), 70000);
  assert.deepEqual(errors, []);
  await context.close();

  const first = await openApp();
  await first.page.click('[data-skip]');
  await first.page.waitForSelector('#sheet [data-asof]');
  assert.equal(await first.page.textContent('#sheet [data-asof]'), 'Balance today');
  await first.context.close();
});

test('a page with a back arrow has no ✕, which would close the whole app', async () => {
  const { page, context } = await openApp(baseData());
  const shown = async () => [await page.isVisible('#back'), await page.isVisible('#close-app')];
  assert.deepEqual(await shown(), [false, true]);
  await openSettings(page, 'accounts'); assert.deepEqual(await shown(), [true, false]);
  await page.click('#back'); assert.deepEqual(await shown(), [false, true]);
  await page.click('.tabs button[data-tab="history"]'); await page.click('[data-search]'); assert.deepEqual(await shown(), [true, false]);
  await context.close();
});
