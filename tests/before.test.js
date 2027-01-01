'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, openNewEntry, pickAction, baseData, entry, teardown, checkScreen } = require('./helpers');

after(teardown);

// Money that moved before the start date (1 December here) is already in the starting balances.
const at = { beforeLoad: page => page.clock.setFixedTime(new Date('2026-12-22T10:00:00')) };
const office = { id: 'c', name: 'Office', installment: 10000, months: 10, payoutTurn: 3, startMonth: '2026-08' };
const data = (entries = [], more = {}) => baseData({ people: [{ id: 'p', name: 'Ahmed' }], committees: [office], investments: [{ id: 'i', name: 'Fund', kind: 'Mutual fund' }], entries,
  settings: { openingDate: '2026-12-01', setupDone: true, welcomeSeen: true, lastAccount: 'hbl' }, ...more });
const oldOnes = acc => [entry('lend', 50000, '2026-10-10', { personId: 'p', ...acc }),
  ...['08', '09', '10', '11'].map(m => entry('committee_pay', 10000, `2026-${m}-05`, { committeeId: 'c', ...acc })),
  entry('committee_receive', 100000, '2026-10-20', { committeeId: 'c', ...acc })];
const flat = (page, sel) => page.$eval(sel, e => e.innerText.replace(/\s+/g, ' '));
const figures = page => page.evaluate(() => ({ acc: totalInAccounts(), lent: lendingOutstanding(), com: committeesNet(), inv: investmentsValue(), owe: borrowedOutstanding() }));
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('expense-manager-v1')).entries);

test('an old loan entered with its real date leaves the balances alone, and the money coming back is a normal entry', async () => {
  const { page, context, errors } = await openApp(data([], { people: [] }), at);
  await openNewEntry(page); await page.fill('#f-amount', '50000');
  await pickAction(page, 'lend'); await page.fill('#f-newperson', 'Ahmed');
  assert.equal(await page.isVisible('#f-before'), false, 'not asked for today');
  await page.fill('#f-date', '2026-10-10');
  assert.equal(await page.getAttribute('[data-before]', 'aria-checked'), 'true');
  assert.equal(await page.isVisible('[data-open="account"]'), false, 'no account to choose');
  assert.equal(await page.inputValue('#f-newperson'), 'Ahmed', 'what was typed stays');
  await checkScreen(page, '#sheet');
  await page.click('#sheet [type=submit]');
  assert.match(await page.textContent('#toast'), /Balances stay the same/);
  assert.deepEqual(await figures(page), { acc: 105000, lent: 50000, com: 0, inv: 0, owe: 0 });
  const [e] = await saved(page);
  assert.deepEqual([e.before, e.accountId, e.date], [true, undefined, '2026-10-10']);

  await page.click('.tabs button[data-tab="invest"]'); await page.click('[data-person]');
  assert.match(await flat(page, '#sheet'), /Before the app/);
  await page.click('#sheet [data-act="repay"]'); await page.fill('#f-amount', '50000'); await page.click('#sheet [type=submit]');
  assert.deepEqual(await figures(page), { acc: 155000, lent: 0, com: 0, inv: 0, owe: 0 });
  assert.deepEqual(errors, []);
  await context.close();
});

test('every kind of old savings entry counts in what is owed or held, and in no balance, month or statement', async () => {
  const before = { before: true };
  const { page, context, errors } = await openApp(data([...oldOnes(before), entry('borrow', 9000, '2026-10-01', { personId: 'p', ...before }), entry('payback', 2000, '2026-11-01', { personId: 'p', ...before }),
    entry('invest', 30000, '2026-01-01', { investmentId: 'i', ...before }), entry('divest', 5000, '2026-02-01', { investmentId: 'i', ...before }), entry('repay', 1000, '2026-11-02', { personId: 'p', ...before })]), at);
  assert.deepEqual(await figures(page), { acc: 105000, lent: 49000, com: -60000, inv: 25000, owe: 7000 });
  const r = await page.evaluate(() => {
    const month = m => periodRange('month', new Date(2026, m, 15)), f = flows(db.entries);
    return { f: Object.values(f).every(v => v === 0), oct: statement(month(9), 'all').items.length, dec: statement(month(11), 'all'), start: moneyAtStart(month(11)), mail: monthStatement('2026-12').all.closing, zakat: zakatParts(cleanZakat({ date: '2026-12-20' })) };
  });
  assert.equal(r.f, true); assert.equal(r.oct, 0);
  assert.deepEqual([r.dec.opening, r.dec.closing, r.start, r.mail], [105000, 105000, 105000, 105000]);
  assert.deepEqual([r.zakat.accounts, r.zakat.lent, r.zakat.owed], [105000, 49000, 67000]);
  await page.click('.tabs button[data-tab="invest"]');
  assert.equal(await page.$('[data-oldentries]'), null, 'nothing left to check');
  assert.equal(await page.evaluate(() => { ui.search = { ...NO_FILTERS, q: 'ahmed', shown: 50 }; return findEntries(ui.search).length; }), 4, 'search finds them');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the switch: off by default on the start date, absent after it and for spending, and can be changed later', async () => {
  const { page, context, errors } = await openApp(data(), at);
  await openNewEntry(page); await page.fill('#f-amount', '700'); await page.fill('#f-date', '2026-10-10');
  assert.equal(await page.isVisible('#f-before'), false, 'not for spending');
  await pickAction(page, 'invest');
  assert.equal(await page.getAttribute('[data-before]', 'aria-checked'), 'true');
  await page.fill('#f-date', '2026-12-02'); assert.equal(await page.isVisible('#f-before'), false);
  assert.equal(await page.isVisible('[data-open="account"]'), true);
  await page.fill('#f-date', '2026-12-01'); assert.equal(await page.getAttribute('[data-before]', 'aria-checked'), 'false');
  await page.click('[data-before]');
  assert.equal(await page.getAttribute('[data-before]', 'aria-checked'), 'true');
  await page.click('#sheet [type=submit]');
  assert.deepEqual(await figures(page), { acc: 105000, lent: 0, com: 0, inv: 700, owe: 0 });
  const open = () => page.evaluate(() => entryForm(db.entries[0]));
  // A later change of the start date keeps the choice.
  await page.evaluate(() => { db.settings.openingDate = '2026-11-01'; }); await open();
  await page.fill('#f-note', 'x'); await page.click('#sheet [type=submit]');
  assert.equal((await saved(page))[0].before, true);
  await open(); await page.click('[data-before]'); await page.click('#sheet [type=submit]');
  assert.deepEqual([(await figures(page)).acc, (await saved(page))[0].accountId], [104300, 'hbl']);
  assert.deepEqual(errors, []);
  await context.close();
});

test('old entries that change balances are listed once, corrected together, and can be undone', async () => {
  const { page, context, errors } = await openApp(data([...oldOnes({ accountId: 'hbl' }), entry('expense', 10, '2026-10-01', { accountId: 'hbl', categoryId: 'home' })]), at);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.click('.tabs button[data-tab="invest"]'); await page.click('#eye-all');
  assert.match(await flat(page, '[data-oldentries]'), /6 entries change your balances/);
  await page.click('[data-oldentries]');
  assert.match(await flat(page, '#sheet'), /Office, 4 installments 5 Aug 2026 to 5 Nov 2026 · −Rs 40,000/);
  assert.match(await flat(page, '#b-after'), /HBL Rs 99,990 now Rs 109,990/);
  await checkScreen(page, '#sheet');
  await page.click('[data-group]:right-of(:text("Lent to Ahmed"))');
  assert.match(await flat(page, '#b-after'), /HBL Rs 49,990/);
  await page.click('[data-save]');
  assert.deepEqual(await figures(page), { acc: 54990, lent: 50000, com: -60000, inv: 0, owe: 0 });
  assert.equal(await page.$('[data-oldentries]'), null, 'not asked again, also for the one left as it was');
  await page.click('#toast button');
  assert.equal((await figures(page)).acc, 114990);
  assert.ok(await page.$('[data-oldentries]'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('the mark survives a reload and a restore, and bad values are dropped', async () => {
  const { page, context } = await openApp(data([entry('lend', 500, '2026-10-10', { personId: 'p', before: true, accountId: 'hbl' }), entry('lend', 5, '2026-10-11', { personId: 'p', before: 'yes', accountId: 'hbl' }),
    entry('expense', 7, '2026-10-11', { categoryId: 'home', before: true, accountId: 'hbl' }), entry('lend', 6, '2026-10-12', { personId: 'p', before: false, accountId: 'hbl' })]), at);
  const r = await page.evaluate(() => db.entries.map(e => [e.before, e.accountId]));
  assert.deepEqual(r, [[true, undefined], [undefined, 'hbl'], [undefined, 'hbl'], [false, 'hbl']]);
  await context.close();
});

test('a committee that began before the app asks what was paid and received, and adds it without touching the balances', async () => {
  const { page, context, errors } = await openApp(data([], { committees: [] }), at);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.click('.tabs button[data-tab="invest"]'); await page.click('[data-newcom]');
  assert.equal(await page.isVisible('#m-old'), false, 'not for one that starts this month');
  await page.fill('#m-name', 'Office'); await page.fill('#m-inst', '10000'); await page.fill('#m-months', '10'); await page.fill('#m-turn', '3'); await page.fill('#m-start', '2026-08');
  assert.deepEqual([await page.inputValue('#m-paid'), await page.inputValue('#m-got')], ['4', '100,000']);
  assert.match(await flat(page, '#m-old'), /1 Dec 2026.*4 of 10 paid. You still have Rs 60,000 to pay back/);
  await checkScreen(page, '#sheet');
  await page.fill('#m-paid', '11'); await page.click('#sheet [type=submit]');
  assert.match(await page.textContent('#toast'), /0 to 10/); assert.equal((await saved(page) || []).length, 0);
  await page.fill('#m-paid', '3'); await page.fill('#m-months', '12');
  assert.equal(await page.inputValue('#m-paid'), '3', 'a typed figure is kept');
  await page.fill('#m-months', '10'); await page.click('#sheet [type=submit]');
  assert.deepEqual(await figures(page), { acc: 105000, lent: 0, com: -70000, inv: 0, owe: 0 });
  assert.deepEqual((await saved(page)).map(e => [e.date, e.amount, e.before]), [['2026-08-01', 10000, true], ['2026-09-01', 10000, true], ['2026-10-01', 10000, true], ['2026-10-01', 100000, true]]);
  await page.click('[data-com]');
  assert.match(await flat(page, '#sheet'), /3 of 10 installments paid/);
  await page.click('[data-editcom]');
  assert.equal(await page.isVisible('#m-old'), false, 'not asked twice');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a committee already in the app can get its old payments too, but nothing is added unless typed', async () => {
  const { page, context, errors } = await openApp(data([], { committees: [{ ...office, payoutTurn: 8 }] }), at);
  await page.evaluate(() => committeeForm(db.committees[0]));
  assert.deepEqual([await page.inputValue('#m-paid'), await page.inputValue('#m-got')], ['', '']);
  await page.fill('#m-name', 'New name'); await page.click('#sheet [type=submit]');
  assert.equal(await page.evaluate(() => db.entries.length), 0);
  await page.evaluate(() => committeeForm(db.committees[0]));
  await page.fill('#m-paid', '4'); await page.click('#sheet [type=submit]');
  assert.deepEqual(await figures(page), { acc: 105000, lent: 0, com: 40000, inv: 0, owe: 0 });
  assert.equal(await page.evaluate(() => db.committees.length), 1);
  assert.deepEqual(errors, []);
  await context.close();
});
