'use strict';
// Advisor: which suggestions appear, their figures, hiding them, and what their buttons do.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown, checkScreen, importFile } = require('./helpers');

after(teardown);

const at = day => ({ beforeLoad: page => page.clock.setFixedTime(new Date(`${day}T10:00:00`)) });
const spend = (amount, date, categoryId, more = {}) => entry('expense', amount, date, { accountId: 'hbl', categoryId, method: 'pos', action: 'pos', ...more });
const salary = (amount, date) => entry('income', amount, date, { accountId: 'hbl', source: 'salary', action: 'salary' });
const text = (page, sel) => page.$eval(sel, e => e.innerText.replace(/\s+/g, ' '));
/** Three ordinary months (Sep to Nov 2026), then `extra`. Usual: 200,000 in, 100,000 out. */
const months = (extra = [], more = {}) => baseData({ settings: { openingDate: '2026-09-01', setupDone: true, welcomeSeen: true, lastAccount: 'hbl' },
  entries: ['2026-09', '2026-10', '2026-11'].flatMap(m => [salary(200000, m + '-01'), spend(60000, m + '-02', 'home'), spend(30000, m + '-10', 'groceries'), spend(10000, m + '-12', 'dining')]).concat(extra), ...more });
const rich = { accounts: [{ id: 'hbl', name: 'HBL', kind: 'bank', emoji: '🏦', opening: 0 }, { id: 'cash', name: 'CASH', kind: 'cash', emoji: '💵', opening: 0 }] };
/** The first suggestion, on the Advisor page. */
const FIRST = '#view [data-advice]';
const first = async page => { if (await page.$('#advisor-btn')) await page.click('#advisor-btn'); return text(page, FIRST); };
const keys = page => page.evaluate(() => adviceNow(adviceFigures()).map(hiddenKey));
async function using(data, day, fn) {
  const { page, context, errors } = await openApp(data, at(day));
  await fn(page);
  assert.deepEqual(errors, []);
  await context.close();
}

test('a category above usual is found, explained, and gets a limit with one tap', () => using(months([salary(200000, '2026-12-01'), ...[4, 5, 11, 12].map(d => spend(6000, `2026-12-${String(d).padStart(2, '0')}`, 'dining'))], rich), '2026-12-22', async page => {
  assert.deepEqual(await keys(page), ['rise:dining@2026-12']);
  assert.match(await first(page), /Dining & outings is Rs 14,000 above usual Rs 24,000 this month\. You usually spend Rs 10,000\. Act now/);
  await page.click(`${FIRST} .tap-in`);
  const s = await text(page, '#sheet');
  assert.match(s, /4 of 4 were on Friday to Sunday Together Rs 24,000/);
  assert.match(s, /about 3 fewer purchases One costs you Rs 6,000/);
  assert.deepEqual(await page.$$eval('.advice-bars .cmp-label', l => l.map(x => x.textContent)), ['Sep', 'Oct', 'Nov', 'Dec']);
  await page.click('#sheet [data-act]');
  assert.deepEqual(await page.evaluate(() => db.budgets.limits), [{ categoryId: 'dining', amount: 10000 }]);
  assert.deepEqual(await keys(page), ['budget:dining@2026-12'], 'with a limit, the budget is what counts');
  await page.click('#toast button');
  assert.deepEqual(await page.evaluate(() => db.budgets.limits), []);
}));

test('small rises, new categories, recurring bills and zakat raise nothing', () => using(months([salary(200000, '2026-12-01'), spend(11900, '2026-12-05', 'dining'), spend(33000, '2026-12-05', 'groceries'),
  spend(90000, '2026-12-06', 'renovation'), spend(90000, '2026-12-07', 'home', { recurringId: 'r', recurringDue: '2026-12-07' }), spend(20000, '2026-12-08', 'dining', { zakatFor: '2026-12-08' })],
{ accounts: [{ ...rich.accounts[0], opening: 900000 }] }), '2026-12-22', async page => {
  assert.deepEqual((await keys(page)).filter(k => k.startsWith('rise')), []);
}));

test('one big month does not change what is usual, and with little history the month is named', async () => {
  const odd = months([spend(500000, '2026-10-20', 'dining'), spend(24000, '2026-12-05', 'dining')], { accounts: [{ ...rich.accounts[0], opening: 2000000 }] });
  await using(odd, '2026-12-22', async page => assert.match(await first(page), /Rs 14,000 above usual/));
  const short = months([spend(24000, '2026-12-05', 'dining')], { accounts: [{ ...rich.accounts[0], opening: 900000 }] });
  short.settings.openingDate = '2026-10-15'; short.entries = short.entries.filter(e => e.date >= '2026-10-15');
  await using(short, '2026-12-22', async page => assert.match(await first(page), /Rs 14,000 more than in November.*In November you spent Rs 10,000/));
});

test('the first week still looks at the month before', () => using(months([salary(200000, '2026-12-01'), spend(24000, '2026-12-05', 'dining')], rich), '2027-01-03', async page => {
  assert.ok((await keys(page)).includes('rise:dining@2026-12'));
  assert.match(await first(page), /Rs 24,000 in December/);
  await page.clock.setFixedTime(new Date('2027-01-08T10:00:00'));
  assert.ok(!(await keys(page)).includes('rise:dining@2026-12'));
}));

test('a budget that is over, or will run out at this pace', () => using(months([salary(200000, '2026-12-01'), spend(12000, '2026-12-05', 'dining'), spend(18000, '2026-12-09', 'groceries')],
  { ...rich, budgets: { target: 0, limits: [{ categoryId: 'dining', amount: 10000 }, { categoryId: 'groceries', amount: 30000 }] } }), '2026-12-10', async page => {
  assert.deepEqual(await keys(page), ['budget:groceries@2026-12', 'budget:dining@2026-12']); // 18,000 in 10 of 31 days: 55,800, so 25,800 over
  await page.evaluate(() => adviceDetail('budget:groceries@2026-12'));
  assert.match(await text(page, '#sheet'), /Rs 12,000 is left for 22 days.*lasts about 6 more days So far you spent Rs 1,800 a day.*Keep to Rs 545 a day/);
  await page.click('#sheet [data-act]');
  assert.match(await text(page, '#sheet'), /Groceries.*Rs 18,000/);
  await page.click('#sheet [data-close]');
  assert.match(await text(page, '#sheet'), /may run out early/, 'back on the suggestion');
}));

test('many small purchases are added up', () => using(months([salary(200000, '2026-12-01'), ...Array.from({ length: 16 }, (_, i) => spend(900, `2026-12-${10 + i % 9}`, i % 4 ? 'other' : 'transport'))],
  rich), '2026-12-22', async page => {
  assert.deepEqual(await keys(page), ['small@2026-12']);
  assert.match(await first(page), /Small purchases add up to Rs 14,400 16 of up to Rs 1,000 each/);
}));

test('spending more than earned comes first, and saving less each month is noticed', async () => {
  await using(months([salary(200000, '2026-12-01'), spend(230000, '2026-12-05', 'renovation')], { accounts: [{ ...rich.accounts[0], opening: 900000 }] }), '2026-12-22', async page => {
    assert.equal((await keys(page))[0], 'overspent@2026-12');
    assert.match(await first(page), /You spent Rs 30,000 more than you earned Rs 230,000 spent and Rs 200,000 earned this month/);
  });
  await using(months([spend(20000, '2026-10-20', 'other'), spend(50000, '2026-11-20', 'other')], { accounts: [{ ...rich.accounts[0], opening: 200000 }] }), '2026-12-22', async page => {
    assert.deepEqual(await keys(page), ['savingless@2026-12']);
    assert.match(await first(page), /50% of your income in September, 40% in October and 25% in November/);
  });
});

test('bills before the next income are added up against your money', () => {
  const rec = (id, action, amount, next, more) => ({ id, name: id, action, amount, accountId: 'hbl', every: 'month', day: Number(next.slice(8)), remind: 0, next, ...more });
  return using(baseData({ accounts: [{ id: 'hbl', name: 'HBL', kind: 'bank', emoji: '🏦', opening: 50000 }], entries: [spend(1000, '2026-12-20', 'home')], settings: { openingDate: '2026-12-15', setupDone: true, welcomeSeen: true },
    recurring: [rec('Rent', 'sendpay', 40000, '2026-12-25', { categoryId: 'home' }), rec('School', 'sendpay', 15000, '2026-12-28', { categoryId: 'education' }), rec('Pay', 'salary', 200000, '2027-01-01'), rec('Late', 'sendpay', 99000, '2027-01-02', { categoryId: 'home' })] }), '2026-12-22', async page => {
    assert.deepEqual(await keys(page), ['short@2026-12']);
    assert.match(await first(page), /You may be Rs •••• short before your next income School on 28 Dec is the first/, 'balances stay hidden');
    await page.click('#eye-all');
    assert.match(await first(page), /You may be Rs 6,000 short/);
    await page.evaluate(() => { db.recurring[2].next = '2026-12-22'; });
    assert.deepEqual(await keys(page), [], 'nothing on the day the income is due');
  });
});

test('safety money: months covered, how long it takes, and a savings target from it', () => using(months([], { accounts: [{ ...rich.accounts[0], opening: -180000 }] }), '2026-12-22', async page => {
  await page.click('#eye-all'); // 3 x 100,000 saved, less 180,000 at the start
  assert.match(await first(page), /Your accounts would cover 1\.2 months/);
  await page.click(`${FIRST} .tap-in`);
  assert.match(await text(page, '#sheet'), /3 months of spending is Rs 300,000.*You have Rs 120,000.*Keep Rs 100,000 a month in your accounts You would be there in about 2 months.*Rs 180,000 is still missing/);
  await page.click('#sheet [data-eye]');
  assert.match(await text(page, '#sheet'), /You have Rs ••••/);
  await page.click('#sheet [data-act]');
  assert.equal(await page.evaluate(() => db.budgets.target), 100000);
}));

test('suggestions can be hidden for a month, as planned, or for good, and brought back', () => using(months([salary(200000, '2026-12-01'), spend(24000, '2026-12-05', 'dining')], { accounts: [{ ...rich.accounts[0], opening: -300000 }] }), '2026-12-22', async page => {
  await page.click('#advisor-btn');
  assert.deepEqual(await keys(page), ['rise:dining@2026-12', 'cushion']);
  await page.click('[data-advice="rise:dining@2026-12"] .tap-in'); await page.click('#sheet [data-never]');
  await page.click('[data-advice="cushion"] .tap-in'); await page.click('#sheet [data-later]');
  assert.deepEqual(await page.evaluate(() => db.advice.hidden), [{ key: 'rise:dining@2026-12', until: '' }, { key: 'cushion', until: '2027-01-01' }]);
  assert.match(await text(page, '#view'), /Nothing needs your attention now.*Show 2 hidden suggestions/);
  await page.clock.setFixedTime(new Date('2027-01-01T10:00:00'));
  assert.deepEqual(await keys(page), ['cushion']);
  await page.clock.setFixedTime(new Date('2026-12-22T10:00:00'));
  await page.click('[data-adviceback]');
  assert.equal((await keys(page)).length, 2);
  await page.click('[data-advice="cushion"] .tap-in'); await page.click('#sheet [data-never]');
  await page.clock.setFixedTime(new Date('2027-02-20T10:00:00'));
  assert.ok(!(await keys(page)).includes('cushion'));
}));

test('the first weeks say what to do now, and an empty app shows no icon', async () => {
  const d = baseData({ entries: [spend(1000, '2026-12-14', 'home')], settings: { openingDate: '2026-12-13', setupDone: true, welcomeSeen: true } });
  await using(d, '2027-01-16', async page => {
    await page.click('#advisor-btn');
    assert.match(await text(page, '#view'), /until 31 Jan\. 35 of 50 days/);
    assert.match(await text(page, '#view'), /What you can do now .*Add your monthly bills and salary.*Choose how much to save/);
  });
  await using(baseData(), '2026-12-22', async page => assert.equal(await page.$('#advisor-btn'), null));
});

test('a page opened from the advisor goes back to it, then to Home', () => using(baseData({ entries: [spend(1000, '2026-12-14', 'home')], settings: { openingDate: '2026-12-13', setupDone: true, welcomeSeen: true } }), '2026-12-22', async page => {
  const title = () => page.textContent('#title');
  await page.click('#advisor-btn');
  assert.equal(await page.$eval('.tabs .active', b => b.dataset.tab), 'home');
  for (const back of [() => page.click('#back'), () => page.goBack()]) {
    await page.click('#view [data-page="budgets"]'); assert.equal(await title(), 'Budgets');
    await back(); await page.waitForFunction(() => document.querySelector('#title').textContent === 'Advisor');
  }
  await page.goBack(); await page.waitForSelector('#month-card');
  assert.equal(await page.evaluate(() => ui.settingsPage), null);
}));

test('a sheet button that opens a page leaves the back gesture in order', () => using(months([salary(200000, '2026-12-01'), spend(230000, '2026-12-05', 'renovation')], { accounts: [{ ...rich.accounts[0], opening: 900000 }] }), '2026-12-22', async page => {
  await page.click('#advisor-btn');
  await page.click('[data-advice^="overspent"] .tap-in'); await page.click('#sheet [data-act]');
  await page.waitForSelector('#b-target');
  await page.goBack(); await page.waitForSelector('[data-advice^="overspent"]');
  await page.goBack(); await page.waitForSelector('#month-card');
}));

test('bad data in a backup is dropped, and names are never run as code', () => using(baseData(), '2026-12-22', async page => {
  const evil = '<img src=x onerror="window.hacked=1">';
  const d = months([salary(200000, '2026-12-01'), spend(24000, '2026-12-05', 'x1', { note: evil })], { categories: [{ id: 'x1', name: evil, emoji: '🍲', color: '#111111' }, { id: 'home', name: 'Home', emoji: '🏠', color: '#111111' }],
    advice: { hidden: [{ key: 'a', until: '' }, { key: 'a', until: '' }, { key: 'b', until: 'soon' }, { key: '', until: '' }, 5, { key: evil, until: '2027-01-01', more: 1 }] } });
  d.entries.forEach(e => { if (e.categoryId === 'dining') e.categoryId = 'x1'; });
  await importFile(page, d);
  assert.deepEqual(await page.evaluate(() => db.advice), { hidden: [{ key: 'a', until: '' }, { key: evil, until: '2027-01-01' }] });
  await page.evaluate(() => { showTab('home'); openSettingsPage('advisor'); });
  await page.click('[data-advice^="rise"] .tap-in');
  assert.match(await text(page, '#sheet'), /<img src=x/);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.equal(await page.$('#sheet img, #view img'), null);
}));

test('the advisor is readable and easy to tap on a small phone', () => using(months([salary(200000, '2026-12-01'), spend(24000, '2026-12-05', 'dining'), spend(230000, '2026-12-06', 'renovation')], { accounts: [{ ...rich.accounts[0], opening: -100000 }] }), '2026-12-22', async page => {
  await page.setViewportSize({ width: 320, height: 640 });
  await checkScreen(page, '#view', 'Home');
  await page.evaluate(() => openSettingsPage('advisor')); await checkScreen(page, '#view', 'Advisor');
  for (const k of await keys(page)) { await page.evaluate(key => adviceDetail(key), k); await checkScreen(page, '#sheet', k); }
}));

test('the icon next to the balance counts what is new, and the number goes once the page was opened', () => using(months([salary(200000, '2026-12-01'), spend(24000, '2026-12-05', 'dining')], { accounts: [{ ...rich.accounts[0], opening: -300000 }] }), '2026-12-22', async page => {
  const label = () => page.getAttribute('#advisor-btn', 'aria-label');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.click('#eye-all');
  assert.equal(await text(page, '#advisor-btn'), '2'); assert.equal(await label(), 'Advisor, 2 new suggestions');
  await checkScreen(page, '#view');
  const saved = await page.evaluate(() => localStorage.getItem(STORE_KEY));
  await page.click('#advisor-btn'); await page.click('#back');
  assert.equal(await text(page, '#advisor-btn'), ''); assert.equal(await label(), 'Advisor');
  assert.equal(await page.evaluate(() => localStorage.getItem(STORE_KEY)), saved, 'looking changes no saved data');
  await page.evaluate(() => { db.budgets = { target: 0, limits: [{ categoryId: 'groceries', amount: 100 }] }; db.entries.push({ ...db.entries.find(e => e.categoryId === 'groceries'), id: 'new', date: '2026-12-20' }); render(); });
  assert.equal(await label(), 'Advisor, 1 new suggestion');
}));
