'use strict';
// Settings: a short list of rows with their current state, and a page behind each longer subject.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, openSettings, teardown } = require('./helpers');

after(teardown);

const title = page => page.textContent('#title');
const PAGES = { accounts: 'Accounts', categories: 'Expense categories', backup: 'Backup', statement: 'Monthly statement', app: 'Install on your phone' };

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
