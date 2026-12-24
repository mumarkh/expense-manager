'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown, checkScreen, importFile } = require('./helpers');

after(teardown);

const at = day => ({ beforeLoad: page => page.clock.setFixedTime(new Date(day + 'T10:00:00')) });
const flat = (page, sel) => page.$eval(sel, e => e.innerText.replace(/\s+/g, ' '));
const all = { accounts: true, lent: true, committees: true, investments: true, gold: true, owed: true };
const z = more => ({ date: '2027-02-08', count: all, gold: 0, nisab: 50000, taken: 0, ...more });

test('counts what was owned on the date, less debts, and only when it reaches the nisab', async () => {
  const d = baseData({ people: [{ id: 'p', name: 'Ali' }, { id: 'q', name: 'Sara' }], investments: [{ id: 'i', name: 'Fund', kind: 'Mutual fund' }],
    committees: [{ id: 'c', name: 'C', installment: 5000, months: 12, payoutTurn: 12, startMonth: '2026-01' }],
    entries: [entry('lend', 10000, '2026-12-01', { accountId: 'hbl', personId: 'p' }), entry('borrow', 15000, '2026-12-02', { accountId: 'hbl', personId: 'q' }),
      entry('committee_pay', 5000, '2026-12-03', { accountId: 'hbl', committeeId: 'c' }), entry('invest', 20000, '2026-12-04', { accountId: 'hbl', investmentId: 'i' }),
      entry('expense', 40000, '2027-02-20', { accountId: 'hbl', categoryId: 'home' })],
    zakat: z({ gold: 100000 }) });
  const { page, context, errors } = await openApp(d, at('2027-03-01'));
  const r = await page.evaluate(() => zakatResult(db.zakat));
  assert.deepEqual(r.parts, { accounts: 85000, lent: 10000, committees: 5000, investments: 20000, gold: 100000, owed: 15000 });
  assert.deepEqual([r.counted, r.less, r.net, r.due], [220000, 15000, 205000, 5125], 'spending after the date changes nothing');
  assert.equal(await page.evaluate(() => zakatResult({ ...db.zakat, count: { ...db.zakat.count, gold: false } }).due), 2625);
  assert.deepEqual(await page.evaluate(() => { const x = zakatResult({ ...db.zakat, nisab: 205001 }); return [x.reached, x.due]; }), [false, 0]);
  assert.equal(await page.evaluate(() => db.entries.length), 5, 'looking back leaves the data as it is');
  assert.deepEqual(errors, []);
  await context.close();
});

test('set up, bank deduction, payment and next year', async () => {
  const { page, context, errors } = await openApp(baseData(), at('2027-02-08'));
  await page.evaluate(() => toggleAmounts(true));
  await page.click('.tabs button[data-tab="invest"]');
  await page.click('[data-zakat]');
  assert.match(await page.innerText('#z-hijri'), /1 Ramadan 1448/);
  await page.click('#sheet [type=submit]');
  assert.equal(await page.isVisible('#z-nisab'), true, 'needs the nisab');
  await page.fill('#z-nisab', '100000');
  await page.click('#sheet [type=submit]');
  assert.match(await flat(page, '#sheet'), /Zakat to pay \(2\.5%\) Rs 2,625/);
  await page.click('[data-taken]'); await page.fill('#ask-value', '625'); await page.click('#sheet [type=submit]');
  await page.click('[data-payzakat]');
  assert.equal(await page.inputValue('#f-amount'), '2,000');
  await page.fill('#f-amount', '1500');
  await page.click('#sheet [type=submit]');
  assert.match(await flat(page, '#sheet'), /Paid so far Rs 1,500 Left to pay Rs 500/);
  assert.deepEqual(await page.evaluate(() => { const e = db.entries[0]; return [e.type, catById(e.categoryId).name, e.note, e.zakatFor]; }), ['expense', 'Charity', 'Zakat', '2027-02-08']);
  assert.match(await page.evaluate(() => otherDues()[0].amount), /Rs 500/);
  await page.click('[data-nextyear]');
  assert.deepEqual(await page.evaluate(() => [db.zakat.date, db.zakat.nisab, hijriText(db.zakat.date)]), ['2028-01-28', 0, '1 Ramadan 1449']);
  await page.reload(); await page.waitForSelector('#view .card');
  assert.equal(await page.evaluate(() => db.zakat.date + db.entries[0].zakatFor), '2028-01-282027-02-08');
  assert.deepEqual(errors, []);
  await context.close();
});

test('reminds a week before, stays until paid, then waits for the next Islamic year', async () => {
  const { page, context } = await openApp(baseData({ zakat: z() }), at('2027-01-20'));
  const due = () => page.evaluate(() => { const x = otherDues()[0]; return [x.date, x.from, x.from <= today()]; });
  assert.deepEqual(await due(), ['2027-02-08', '2027-02-01', false]);
  await page.clock.setFixedTime(new Date('2027-02-10T10:00:00'));
  assert.deepEqual(await due(), ['2027-02-08', '2027-02-01', true]);
  await page.evaluate(() => { db.zakat.taken = 1e6; });
  assert.deepEqual(await due(), ['2028-01-28', '2028-01-21', false]);
  await page.evaluate(() => render());
  await page.click('.due-card [data-zakat]');
  assert.equal(await page.evaluate(() => db.zakat.date), '2027-02-08', 'a tap a year early does not move the date');
  await context.close();
});

test('bad zakat data in a backup is dropped or repaired', async () => {
  const { page, context, errors } = await openApp(baseData(), at('2027-02-08'));
  await importFile(page, baseData({ zakat: { date: '2027-02-31' } }));
  assert.equal(await page.evaluate(() => db.zakat), undefined);
  const cleaned = await page.evaluate(() => Store.normalize({ ...db, zakat: { date: '2027-02-08', count: { lent: false, x: 1 }, gold: -5, nisab: '<b>', evil: 1 } }).zakat);
  assert.deepEqual(cleaned, z({ count: { ...all, lent: false }, nisab: 0 }));
  assert.deepEqual(errors, []);
  await context.close();
});

test('the zakat screens are readable and easy to tap on a small phone', async () => {
  const { page, context } = await openApp(baseData({ zakat: z({ gold: 100000 }) }), at('2027-02-10'));
  await page.setViewportSize({ width: 320, height: 640 });
  await checkScreen(page, '#view');
  await page.click('.tabs button[data-tab="invest"]'); await checkScreen(page, '#view');
  await page.evaluate(() => zakatSheet()); await checkScreen(page, '#sheet');
  await page.evaluate(() => zakatForm()); await checkScreen(page, '#sheet');
  await context.close();
});
