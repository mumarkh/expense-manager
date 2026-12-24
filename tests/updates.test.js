'use strict';
// The Android app offers new versions from the GitHub release. These tests stand in a fake
// AppUpdater plugin (the real one is Java, see AppUpdaterPlugin.java) and check the screens.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, teardown, openSettings } = require('./helpers');

after(teardown);

/** Opens the app as if inside the Android wrapper, with a fake updater. */
async function openNative(check, installSteps = ['installing']) {
  const { page, context, errors, dialogs } = await openApp(baseData(), { beforeLoad: async p => {
    await p.addInitScript(([check, steps]) => {
      const listeners = {};
      window.__calls = { check: 0, install: 0 };
      window.__emit = (name, data) => (listeners[name] || []).forEach(f => f(data));
      const plugin = (extra) => ({ addListener: (n, f) => { (listeners[n] = listeners[n] || []).push(f); return Promise.resolve({ remove() {} }); }, ...extra });
      window.Capacitor = {
        isNativePlatform: () => true,
        Plugins: {
          App: plugin({ exitApp() {} }),
          AppUpdater: plugin({
            check: async () => { window.__calls.check++; return window.__nextCheck || check; },
            install: () => new Promise((res, rej) => {
              window.__calls.install++;
              window.__finishInstall = (more = {}) => res({ status: steps.shift(), ...more });
              window.__failInstall = msg => rej(new Error(msg));
            }),
          }),
        },
      };
    }, [check, installSteps]);
  } });
  return { page, context, errors, dialogs };
}

const NEW = { available: true, currentCode: 7, currentName: '1.7', versionCode: 12, versionName: '1.12', notes: 'Refreshed look <b>bold</b>' };
const SAME = { available: false, currentCode: 12, currentName: '1.12', versionCode: 12, versionName: '1.12', notes: '' };

test('a newer version shows on Home and installs with one tap', async () => {
  const { page, context, errors } = await openNative(NEW);
  await page.waitForSelector('#update-card');
  const card = await page.innerText('#update-card');
  assert.match(card, /New version 1\.12 is ready/);
  assert.match(card, /Refreshed look <b>bold<\/b>/, 'notes are shown as text, not HTML');
  assert.match(card, /Your entries and settings stay as they are/);

  await page.click('[data-update]');
  assert.equal(await page.evaluate(() => window.__calls.install), 1);
  assert.equal(await page.isDisabled('[data-update]'), true, 'no second download while one runs');
  await page.evaluate(() => window.__emit('progress', { percent: 42 }));
  assert.equal(await page.innerText('[data-update]'), 'Downloading… 42%');

  await page.evaluate(() => window.__finishInstall());
  await page.waitForFunction(() => /Opening installer/.test(document.querySelector('[data-update]').textContent));
  // Installer cancelled: back in the app, the offer is there again.
  await page.evaluate(() => window.__emit('resume'));
  assert.equal(await page.innerText('[data-update]'), 'Update now');
  await context.close();
  assert.deepEqual(errors, []);
});

test('first update asks Android for install permission, then carries on', async () => {
  const { page, context, errors } = await openNative(NEW, ['permission', 'installing']);
  await page.waitForSelector('#update-card');
  await page.click('[data-update]');
  await page.evaluate(() => window.__finishInstall());
  await page.waitForFunction(() => /Install unknown apps/.test(document.querySelector('#update-card').textContent));
  assert.equal(await page.innerText('[data-update]'), 'Continue update');
  await page.evaluate(() => window.__emit('resume'));
  assert.equal(await page.evaluate(() => window.__calls.install), 2, 'coming back starts the install again');
  await context.close();
  assert.deepEqual(errors, []);
});

test('a release that lands during the update: the card follows the version installed', async () => {
  const { page, context, errors } = await openNative(NEW);
  await page.waitForSelector('#update-card');
  await page.click('[data-update]');
  await page.evaluate(() => window.__finishInstall({ versionCode: 13, versionName: '1.13' }));
  await page.waitForFunction(() => /New version 1\.13/.test(document.querySelector('#update-card').textContent));
  await context.close();
  assert.deepEqual(errors, []);
});

test('a failed download looks for the newest release again', async () => {
  const { page, context, errors, dialogs } = await openNative(NEW);
  await page.waitForSelector('#update-card');
  await page.evaluate(() => { window.__nextCheck = { available: true, currentCode: 7, currentName: '1.7', versionCode: 14, versionName: '1.14', notes: '' }; });
  await page.click('[data-update]');
  await page.evaluate(() => window.__failInstall('Could not download the update: the download was damaged'));
  await page.waitForFunction(() => window.__calls.check === 2);
  await page.waitForFunction(() => /New version 1\.14/.test(document.querySelector('#update-card').textContent));
  assert.equal(await page.innerText('[data-update]'), 'Update now');
  assert.match(dialogs.join(' '), /damaged/);
  await context.close();
  assert.deepEqual(errors, []);
});

test('no card when up to date; Settings shows the version and checks on request', async () => {
  const { page, context, errors } = await openNative(SAME);
  await page.waitForFunction(() => window.__calls.check === 1);
  assert.equal(await page.$('#update-card'), null);
  await openSettings(page, 'app');
  assert.equal(await page.textContent('#title'), 'App updates');
  const view = await page.innerText('#view');
  assert.match(view, /Installed version\s+1\.12/);
  assert.doesNotMatch(view, /Install on your phone/);
  await page.click('[data-checkupdate]');
  await page.waitForFunction(() => window.__calls.check === 2);
  await page.waitForFunction(() => /latest version/.test(document.querySelector('#toast').textContent));
  await context.close();
  assert.deepEqual(errors, []);
});

test('the browser version has no updater', async () => {
  const { page, context, errors } = await openApp(baseData());
  assert.equal(await page.$('#update-card'), null);
  await openSettings(page, 'app');
  assert.equal(await page.textContent('#title'), 'Install on your phone');
  const view = await page.innerText('#view');
  assert.doesNotMatch(view, /App updates/);
  await context.close();
  assert.deepEqual(errors, []);
});
