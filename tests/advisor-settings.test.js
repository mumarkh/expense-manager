'use strict';
// Advisor settings: months to keep at hand, the reminder on the 1st, and hidden suggestions.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown, checkScreen, importFile } = require('./helpers');

after(teardown);

const data = (more = {}) => baseData({ settings: { openingDate: '2026-09-01', setupDone: true, welcomeSeen: true, lastAccount: 'hbl' },
  accounts: [{ id: 'hbl', name: 'HBL', kind: 'bank', emoji: '🏦', opening: 0 }],
  entries: ['2026-09', '2026-10', '2026-11'].flatMap(m => [entry('income', 150000, m + '-01', { accountId: 'hbl', source: 'salary', action: 'salary' }), entry('expense', 100000, m + '-02', { accountId: 'hbl', categoryId: 'home', method: 'pos', action: 'pos' })]), ...more });
const text = (page, sel) => page.$eval(sel, e => e.innerText.replace(/\s+/g, ' '));
async function using(d, fn, { native = false, day = '2026-12-22' } = {}) {
  const { page, context, errors } = await openApp(d, { beforeLoad: async p => {
    await p.clock.setFixedTime(new Date(`${day}T10:00:00`));
    if (native) await p.addInitScript(() => {
      const st = window.__notes = { granted: true, pending: [] }, perm = async () => ({ display: st.granted ? 'granted' : 'prompt' });
      window.Capacitor = { isNativePlatform: () => true, Plugins: { LocalNotifications: { addListener() {}, checkPermissions: perm, requestPermissions: async () => { st.granted = true; return perm(); },
        cancelAll: async () => { st.pending = []; }, createChannel: async () => {}, schedule: async o => { st.pending = o.notifications.map(x => [x.title, new Date(x.schedule.at).toString().slice(4, 21)]); } } } };
    });
  } });
  await fn(page);
  assert.deepEqual(errors, []);
  await context.close();
}
const cushion = page => page.evaluate(() => adviceAll(adviceFigures()).find(a => a.key === 'cushion')?.size ?? null);

test('the months to keep at hand change the suggestion, and are kept', () => using(data(), async page => {
  assert.equal(await cushion(page), 150000); // 150,000 there, 300,000 wanted
  await page.evaluate(() => openSettingsPage('advisor')); await page.click('#view [data-page="advisorset"]');
  await page.click('[data-safe="6"]');
  assert.equal(await cushion(page), 450000);
  await page.click('[data-safe="1"]');
  assert.equal(await cushion(page), null);
  assert.deepEqual(await page.evaluate(() => Store.normalize(JSON.parse(localStorage.getItem(STORE_KEY))).advice), { hidden: [], safe: 1 });
  await page.click('[data-safe="3"]');
  assert.deepEqual(await page.evaluate(() => db.advice), { hidden: [] });
}));

test('Android reminds on the 1st, without amounts, until it is turned off', () => using(data(), async page => {
  const notes = () => page.evaluate(() => __notes.pending);
  await page.waitForFunction(() => __notes.pending.length === 2);
  assert.deepEqual(await notes(), [['Your plan for January is ready', 'Jan 01 2027 09:00'], ['Your plan for February is ready', 'Feb 01 2027 09:00']]);
  await page.evaluate(() => openSettingsPage('advisor')); await page.click('#view [data-page="advisorset"]');
  await page.click('[data-remindplan]');
  await page.waitForFunction(() => __notes.pending.length === 0);
  assert.equal(await page.getAttribute('[data-remindplan]', 'aria-checked'), 'false');
  await page.evaluate(() => { __notes.granted = false; });
  await page.click('[data-remindplan]');
  await page.waitForFunction(() => __notes.granted && __notes.pending.length === 2);
}, { native: true }));

test('no reminder before a full month has been recorded', () => using(data({ settings: { openingDate: '2026-12-13', setupDone: true, welcomeSeen: true }, entries: [entry('expense', 100, '2026-12-14', { accountId: 'hbl', categoryId: 'home' })] }), async page => {
  await page.waitForFunction(() => __notes.pending.length === 1);
  assert.equal((await page.evaluate(() => __notes.pending))[0][0], 'Your plan for February is ready');
}, { native: true }));

test('hidden suggestions come back, bad settings are dropped, and it fits a small phone', () => using(data(), async page => {
  await importFile(page, data({ advice: { hidden: [{ key: 'cushion', until: '' }], safe: 99, remind: 'no' } }));
  assert.deepEqual(await page.evaluate(() => db.advice), { hidden: [{ key: 'cushion', until: '' }] });
  await page.evaluate(() => { showTab('settings'); });
  await page.evaluate(() => openSettingsPage('advisor')); await page.click('#view [data-page="advisorset"]');
  await page.setViewportSize({ width: 320, height: 640 });
  await checkScreen(page, '#view');
  await page.click('#back');
  assert.match(await text(page, '#view'), /Show 1 hidden suggestion/);
  await page.click('[data-adviceback]');
  assert.match(await text(page, '#view'), /Your accounts would cover/);
}));
