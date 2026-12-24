'use strict';
// Recurring entries: when they fall due, confirming, skipping, undoing, and Android reminders.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown, openSettings } = require('./helpers');

after(teardown);

const NOW = '2027-01-05T10:00:00';
const rent = (more = {}) => ({ id: 'rent', name: 'House rent', action: 'sendpay', amount: 45000, varies: false, accountId: 'hbl',
  categoryId: 'home', every: 'month', day: 5, remind: 0, next: '2027-01-05', createdAt: '2026-12-01T00:00:00Z', ...more });
const bill = (more = {}) => rent({ id: 'bill', name: 'Electricity', categoryId: 'utilities', amount: 12000, varies: true, day: 4, next: '2027-01-04', ...more });

/** Opens the app on `now` with these recurring items; `native` adds a stand-in for Android's notifications. */
async function open(recurring, extra = {}, { now = NOW, native = null } = {}) {
  const r = await openApp(baseData({ settings: { openingDate: '2026-12-01', setupDone: true, welcomeSeen: true, lastAccount: 'hbl' }, recurring, ...extra }), { beforeLoad: async p => {
    await p.clock.install({ time: new Date(now) });
    if (native) await p.addInitScript(granted => {
      const st = window.__notes = { granted, pending: [], asked: 0, schedules: 0 };
      const perm = async () => ({ display: st.granted ? 'granted' : 'prompt' });
      window.Capacitor = { isNativePlatform: () => true, Plugins: { LocalNotifications: {
        addListener: (n, f) => { st.tap = f; }, checkPermissions: perm,
        requestPermissions: async () => { st.asked++; st.granted = true; return perm(); },
        cancelAll: async () => { st.pending = []; }, createChannel: async () => {},
        schedule: async o => { st.schedules++; st.pending = o.notifications.map(x => ({ ...x, at: new Date(x.schedule.at).toString().slice(0, 21) })); },
      } } };
    }, native.granted);
  } });
  r.db = () => r.page.evaluate(() => JSON.parse(JSON.stringify(db)));
  r.item = async id => (await r.db()).recurring.find(x => x.id === (id || 'rent'));
  return r;
}

test('due dates: month ends, leap days, weeks and years', async () => {
  const { page } = await open([]);
  const got = await page.evaluate(() => {
    const m = { every: 'month', day: 31 }, y = { every: 'year', day: 29, month: 2 }, w = { every: 'week', day: 0 };
    return {
      month: ['2027-01-31', '2027-02-28', '2027-12-31'].map(d => nextAfter(m, d)),
      leap: [nextAfter(y, '2027-02-28'), nextAfter(y, '2028-02-29')],
      week: [occurrenceIn(w, '2027-01-05'), nextAfter(w, '2027-12-26')],
      first: [firstDue({ every: 'month', day: 5 }, '2027-01-05'), firstDue({ every: 'month', day: 4 }, '2027-01-05'), firstDue({ every: 'week', day: 1 }, '2027-01-05'), firstDue({ every: 'year', day: 1, month: 1 }, '2027-01-05')],
    };
  });
  assert.deepEqual(got, {
    month: ['2027-02-28', '2027-03-31', '2028-01-31'], leap: ['2028-02-29', '2029-02-28'], week: ['2027-01-10', '2028-01-02'],
    first: ['2027-01-05', '2027-02-04', '2027-01-11', '2028-01-01'],
  });
});

test('Paid records a fixed amount at once, a double tap does not pay the next item, and deleting the entry makes it due again', async () => {
  const { page, db, item, errors } = await open([rent(), rent({ id: 'fee', name: 'School fee', amount: 9000 })]);
  assert.match(await page.innerText('.due-card'), /House rent[\s\S]*Due today/);
  await page.evaluate(() => { document.querySelector('[data-paid]').click(); document.querySelector('[data-paid]').click(); });
  let d = await db();
  assert.equal(d.entries.length, 1);
  const { type, action, method, amount, date, note, accountId, categoryId, recurringId, recurringDue } = d.entries[0];
  assert.deepEqual({ type, action, method, amount, date, note, accountId, categoryId, recurringId, recurringDue },
    { type: 'expense', action: 'sendpay', method: 'transfer', amount: 45000, date: '2027-01-05', note: 'House rent', accountId: 'hbl', categoryId: 'home', recurringId: 'rent', recurringDue: '2027-01-05' });
  assert.equal((await item()).next, '2027-02-05');
  assert.equal(await page.evaluate(() => accountBalance('hbl')), 55000);

  // Editing keeps the link; reloading keeps everything.
  await page.click('#view [data-edit]');
  await page.fill('#f-amount', '46000');
  await page.click('#sheet button[type=submit]');
  await page.reload();
  await page.waitForSelector('#view [data-edit]');
  d = await db();
  assert.equal(d.entries[0].amount, 46000);
  assert.equal(d.entries[0].recurringId, 'rent');
  assert.equal((await item()).next, '2027-02-05');

  await page.click('#view [data-edit]');
  await page.click('#sheet [data-del]');
  assert.equal((await db()).entries.length, 0);
  assert.equal((await item()).next, '2027-01-05');
  assert.deepEqual(errors, []);
});

test('a bill that changes opens the confirm screen, which can use cash and another date', async () => {
  const { page, db, item } = await open([bill()], { entries: [entry('expense', 11850, '2026-12-04', { action: 'sendpay', method: 'transfer', categoryId: 'utilities', accountId: 'hbl', recurringId: 'bill', recurringDue: '2026-12-04' })] });
  assert.match(await page.innerText('.due-card'), /Due yesterday[\s\S]*About Rs 11,850/);
  await page.click('[data-paid]');
  assert.match(await page.innerText('#sheet'), /Last time: Rs 11,850 on 4 Dec/);
  assert.equal(await page.inputValue('#r-amount'), '11,850');
  await page.fill('#r-amount', 'abc');
  await page.click('#sheet button[type=submit]');
  assert.equal((await db()).entries.length, 1, 'a bad amount records nothing');
  await page.fill('#r-amount', '12,400');
  await page.click('#sheet [data-set=accountId][data-v=cash]');
  assert.equal(await page.inputValue('#r-amount'), '12,400', 'choosing an account keeps the amount');
  await page.fill('#r-date', '2027-01-04');
  await page.click('#sheet button[type=submit]');
  const e = (await db()).entries[1];
  assert.deepEqual([e.amount, e.date, e.action, e.method, e.accountId], [12400, '2027-01-04', 'spend', 'cash', 'cash']);
  assert.equal((await item('bill')).next, '2027-02-04');
});

test('remind me tomorrow and skip record nothing', async () => {
  const { page, db, item } = await open([bill()]);
  await page.click('[data-paid]');
  await page.click('#sheet [data-later]');
  assert.equal(await page.locator('[data-paid]').count(), 0);
  assert.equal((await item('bill')).next, '2027-01-04');
  await page.clock.setSystemTime(new Date('2027-01-06T08:00:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // app left open overnight
  assert.equal(await page.locator('[data-paid]').count(), 1);
  await page.click('[data-paid]');
  await page.click('#sheet [data-skip]');
  const r = await item('bill');
  assert.equal(r.next, '2027-02-04');
  assert.equal(r.snooze, undefined);
  assert.equal((await db()).entries.length, 0);
});

test('set up, see and change a recurring entry from Settings', async () => {
  const { page, db, errors } = await open([]);
  assert.equal(await page.locator('.due-card').count(), 0, 'nothing on Home until something is set up');
  await page.click('.tabs [data-tab=settings]');
  await page.click('[data-recurring]');
  await page.click('#sheet [data-add]');
  await page.click('#sheet button[type=submit]');
  assert.equal((await db()).recurring.length, 0, 'needs a name and amount');
  await page.fill('#r-name', 'House rent');
  await page.click('[data-open=category]'); await page.click('[data-set=categoryId][data-v=home]');
  await page.fill('#r-amount', '45,000');
  await page.fill('#r-day', '32');
  await page.click('#sheet button[type=submit]');
  assert.equal((await db()).recurring.length, 0, 'needs a real day');
  await page.fill('#r-day', '6');
  assert.match(await page.innerText('#r-first'), /First due Wed, 6 Jan 2027/);
  await page.click('#sheet button[type=submit]');
  let r = (await db()).recurring[0];
  assert.deepEqual([r.name, r.amount, r.action, r.day, r.remind, r.next, r.categoryId], ['House rent', 45000, 'sendpay', 6, 1, '2027-01-06', 'home']);
  assert.match(await page.innerText('#sheet'), /Still to pay in January\s*Rs 45,000[\s\S]*0 of 1[\s\S]*Monthly on the 6th · tomorrow/);

  // Confirm early from the list, then move the day: the paid month is not asked for again.
  await page.click('#sheet [data-item]');
  await page.click('#sheet button[type=submit]');
  assert.match(await page.innerText('#sheet'), /Rs 0[\s\S]*1 of 1[\s\S]*Monthly on the 6th · paid/);
  await page.click('#sheet [data-item]');
  await page.click('#sheet [data-edititem]');
  await page.fill('#r-day', '20');
  await page.click('#sheet button[type=submit]');
  assert.equal((await db()).recurring[0].next, '2027-02-20');

  await page.click('#sheet [data-item]');
  await page.click('#sheet [data-edititem]');
  await page.click('#sheet [data-del]');
  assert.equal((await db()).recurring.length, 0);
  assert.equal((await db()).entries.length, 1, 'recorded entries stay');
  assert.deepEqual(errors, []);
});

test('weekly and yearly schedules are saved from the form', async () => {
  const { page, db } = await open([]);
  await page.evaluate(() => recurringForm());
  await page.fill('#r-name', 'Milk'); await page.fill('#r-amount', '900');
  await page.click('[data-open=category]'); await page.click('[data-set=categoryId][data-v=home]');
  await page.click('[data-set=every][data-v=week]');
  await page.click('[data-set=weekday][data-v="0"]');
  await page.click('#sheet button[type=submit]');
  await page.evaluate(() => recurringForm());
  await page.fill('#r-name', 'Car token'); await page.fill('#r-amount', '15000');
  await page.click('[data-open=category]'); await page.click('[data-set=categoryId][data-v=home]');
  await page.click('[data-set=every][data-v=year]');
  await page.selectOption('#r-month', '7'); await page.fill('#r-day', '1');
  await page.click('#sheet button[type=submit]');
  const list = (await db()).recurring;
  assert.deepEqual(list.map(r => [r.every, r.day, r.month, r.next]), [['week', 0, undefined, '2027-01-10'], ['year', 1, 7, '2027-07-01']]);
  // Four Sundays are left in January 2027: 10, 17, 24 and 31.
  assert.equal(await page.evaluate(() => recurringMonth().toPay), 3600);
});

test('salary, committee and investment items are recorded as their own kind', async () => {
  const { page, db } = await open([
    rent({ id: 'sal', name: 'Salary', action: 'salary', amount: 180000 }),
    rent({ id: 'com', name: 'Office committee', action: 'cpay', amount: 20000, committeeId: 'c1' }),
    rent({ id: 'inv', name: 'Fund', action: 'invest', amount: 5000, investmentId: 'i1' }),
  ], { committees: [{ id: 'c1', name: 'Office', installment: 20000, months: 1, payoutTurn: 1, startMonth: '2027-01' }], investments: [{ id: 'i1', name: 'Fund', kind: 'Mutual fund' }] });
  assert.equal(await page.evaluate(() => recurringMonth().toPay), 25000, 'income is not something to pay');
  for (const id of ['sal', 'com', 'inv']) { await page.click(`[data-paid=${id}]`); await page.clock.runFor(800); }
  const d = await db();
  assert.deepEqual(d.entries.map(e => [e.type, e.source, e.committeeId, e.investmentId]),
    [['income', 'salary', undefined, undefined], ['committee_pay', undefined, 'c1', undefined], ['invest', undefined, undefined, 'i1']]);
  assert.deepEqual(await page.evaluate(() => activeRecurring().map(r => r.id)), ['inv', 'sal'], 'the one-installment committee is finished');
});

test('deleted accounts and categories do not break an item', async () => {
  const { page, db } = await open([rent({ accountId: 'gone' }), rent({ id: 'x', name: 'Course', categoryId: 'education' })]);
  await page.click('[data-paid=rent]');
  assert.equal(await page.isVisible('#r-amount'), true, 'asks for the account instead of guessing');
  await page.click('#sheet [data-close]');
  await openSettings(page, 'categories');
  await page.click('[data-cat=education]');
  await page.click('#sheet [data-delcat]');
  assert.equal((await db()).recurring[1].categoryId, 'other');
});

test('bad recurring data in a backup is dropped or repaired', async () => {
  const { page } = await open([]);
  const got = await page.evaluate(() => cleanRecurring([null, 5, { action: 'atm', amount: 5 }, { action: 'sendpay', amount: -1 },
    { action: '__proto__', amount: 5 }, { id: 'ok', action: 'sendpay', amount: '50', every: 'daily', day: 99, remind: 7, next: '2027-02-31', evil: 1 }]));
  assert.equal(got.length, 1);
  assert.deepEqual({ ...got[0] }, { id: 'ok', name: 'Recurring entry', action: 'sendpay', amount: 50, varies: false, accountId: '', every: 'month', day: 1, remind: 0, createdAt: '', next: '2027-02-01' });
});

test('Android: reminders follow the plan, hide amounts, and stop once confirmed', async () => {
  const { page } = await open([rent({ day: 10, next: '2027-01-10', remind: 1 }), bill()], {}, { native: { granted: true } });
  const pending = () => page.evaluate(() => window.__notes.pending);
  await page.waitForFunction(() => window.__notes.pending.length);
  let p = await pending();
  assert.deepEqual(p.map(x => [x.title, x.at]), [
    ['House rent is due tomorrow', 'Sat Jan 09 2027 09:00'], ['Electricity is due today', 'Thu Feb 04 2027 09:00'], ['House rent is due tomorrow', 'Tue Feb 09 2027 09:00'],
    ['Electricity is due today', 'Thu Mar 04 2027 09:00'], ['House rent is due tomorrow', 'Tue Mar 09 2027 09:00']]);
  assert.ok(p.every(x => !/\d{3}/.test(x.title + x.body) && x.isExactNotification === false));
  await page.evaluate(() => { persist(); });
  assert.equal(await page.evaluate(() => window.__notes.schedules), 1, 'nothing changed, nothing sent again');

  await page.evaluate(() => recurringConfirm('rent'));
  await page.click('#sheet button[type=submit]');
  await page.waitForFunction(() => window.__notes.schedules === 2);
  p = await pending();
  assert.equal(p.some(x => x.at.startsWith('Sat Jan 09')), false);
});

test('Android: permission is asked when an item is saved, and can be turned on later', async () => {
  const { page } = await open([rent()], {}, { native: { granted: false } });
  assert.equal(await page.evaluate(() => window.__notes.asked), 0, 'not asked on opening');
  await page.click('[data-recurring]');
  await page.click('#sheet [data-notify]');
  await page.waitForFunction(() => window.__notes.pending.length > 0);
  assert.equal(await page.evaluate(() => window.__notes.asked), 1);
  assert.equal(await page.locator('#sheet [data-notify]').count(), 0);
});
