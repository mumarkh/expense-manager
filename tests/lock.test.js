'use strict';
// App lock, with a stand-in for Android's own unlock screen (the real one is AppLockPlugin.java).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, teardown, checkScreen, openSettings } = require('./helpers');

after(teardown);

async function openNative(saved, { ok = true, available = true } = {}) {
  return openApp(baseData(), { beforeLoad: p => p.addInitScript(([saved, ok, available]) => {
    if (saved && !localStorage.getItem('expense-manager-lock')) localStorage.setItem('expense-manager-lock', JSON.stringify(saved));
    window.__lock = { ok, available, asked: [], hide: null };
    const back = [];
    window.__back = () => back.forEach(f => f());
    window.Capacitor = { isNativePlatform: () => true, Plugins: {
      App: { addListener: (n, f) => { if (n === 'backButton') back.push(f); }, exitApp() { window.__left = true; } },
      AppLock: { status: async () => ({ available: window.__lock.available }), hide: async ({ on }) => { window.__lock.hide = on; },
        unlock: async ({ title }) => { window.__lock.asked.push(title); return { ok: window.__lock.ok }; } } } };
    let hidden = false;
    Object.defineProperty(document, 'hidden', { get: () => hidden });
    window.__away = v => { hidden = v; document.dispatchEvent(new Event('visibilitychange')); };
  }, [saved, ok, available]) });
}
const locked = page => page.evaluate(() => !!document.querySelector('#lock') && getComputedStyle(document.querySelector('#view')).visibility === 'hidden');

test('turning it on and off both need the phone\'s own check', async () => {
  const { page, context, errors } = await openNative(null, { ok: false });
  await page.click('.tabs button[data-tab="settings"]');
  assert.match(await page.innerText('[data-page="lock"]'), /Off/);
  await page.click('[data-page="lock"]');
  await page.click('[data-lock="on"]');
  assert.equal(await page.getAttribute('[data-lock="on"]', 'aria-checked'), 'false', 'check not passed');
  await page.evaluate(() => { __lock.ok = true; });
  await page.click('[data-lock="on"]');
  await page.waitForSelector('[data-lock="on"][aria-checked="true"]');
  await page.click('[data-lock="5"]');
  await page.click('[data-lock="hide"]');
  await page.waitForSelector('[data-lock="hide"][aria-checked="true"]');
  assert.equal(await page.evaluate(() => __lock.hide), true);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('expense-manager-lock'))), { on: true, after: 5, hide: true });
  assert.equal(await page.evaluate(() => JSON.stringify(db).includes('"hide"') || backupJson().includes('"after"')), false, 'not part of the data or backups');
  await page.evaluate(() => { __lock.ok = false; });
  await page.click('[data-lock="on"]');
  assert.equal(await page.getAttribute('[data-lock="on"]', 'aria-checked'), 'true');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a locked app shows nothing until the check passes', async () => {
  const { page, context, errors } = await openNative({ on: true, after: 1 }, { ok: false });
  await page.waitForFunction(() => __lock.asked.length === 1);
  assert.equal(await locked(page), true);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.closest('#lock') !== null || document.activeElement === document.body), true, 'nothing behind it can be reached');
  await page.evaluate(() => __back());
  assert.equal(await page.evaluate(() => window.__left), true, 'back leaves the app');
  await page.evaluate(() => { __lock.ok = true; });
  await page.click('#lock button');
  await page.waitForSelector('#lock', { state: 'detached' });
  assert.equal(await locked(page), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test('it locks again after the chosen time away, and when the clock was set back', async () => {
  const { page, context } = await openNative({ on: true, after: 1 });
  await page.waitForSelector('#lock', { state: 'detached' });
  const away = ms => page.evaluate(async ms => {
    const now = Date.now; __lock.ok = false; const before = __lock.asked.length;
    __away(true); Date.now = () => now() + ms; __away(false); Date.now = now;
    await new Promise(r => setTimeout(r, 20));
    const was = Lock.locked && __lock.asked.length > before; Lock.uncover(); return was;
  }, ms);
  assert.equal(await away(30000), false);
  assert.equal(await away(61000), true);
  assert.equal(await away(-5000), true);
  await page.evaluate(() => { Lock.after = 0; __away(true); });
  assert.equal(await locked(page), true, 'at once');
  await context.close();
});

test('without a screen lock it cannot be turned on, and one removed later does not lock the owner out', async () => {
  const none = await openNative(null, { available: false });
  await openSettings(none.page, 'lock');
  await none.page.click('[data-lock="on"]');
  await none.page.waitForTimeout(50);
  assert.match(none.dialogs[0], /no screen lock yet/);
  await none.context.close();
  const removed = await openNative({ on: true }, { available: false, ok: false });
  await removed.page.waitForSelector('#lock', { state: 'detached' });
  assert.equal(await removed.page.evaluate(() => JSON.parse(localStorage.getItem('expense-manager-lock')).on), false);
  await removed.context.close();
});

test('the browser version has no app lock and is never locked', async () => {
  const { page, context } = await openApp(baseData(), { beforeLoad: p => p.addInitScript(() => localStorage.setItem('expense-manager-lock', '{"on":true}')) });
  assert.equal(await page.$('#lock'), null);
  await page.click('.tabs button[data-tab="settings"]');
  assert.equal(await page.$('[data-page="lock"]'), null);
  await context.close();
});

test('the lock screens are readable and easy to tap on a small phone', async () => {
  const { page, context } = await openNative({ on: true, after: 0, hide: false }, { ok: true });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.waitForFunction(() => !Lock.locked);
  await page.evaluate(() => openSettingsPage('lock')); await checkScreen(page, '#view');
  await page.evaluate(() => { window.__lock.ok = false; window.__away(true); window.__away(false); });
  await page.waitForSelector('#lock'); await checkScreen(page, '#lock');
  await context.close();
});
