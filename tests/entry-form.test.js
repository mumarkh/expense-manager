'use strict';
// The entry form: nothing is guessed, typed text is not lost, undo, and returning to the sheet it was opened from.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, openNewEntry, pickAction, baseData, entry, teardown } = require('./helpers');

after(teardown);

const sheetOpen = page => page.isVisible('#sheet');
const submit = page => page.click('#sheet button[type="submit"]');
const entries = page => page.evaluate(() => JSON.parse(JSON.stringify(db.entries)));
const savings = () => baseData({
  people: [{ id: 'p', name: 'Ahmed' }], committees: [{ id: 'c', name: 'Office', installment: 1000, months: 12, payoutTurn: 5, startMonth: '2026-01' }],
  investments: [{ id: 'i', name: 'Fund', kind: 'Gold' }],
  entries: [entry('lend', 500, '2026-01-02', { id: 'l1', action: 'lend', accountId: 'hbl', personId: 'p' }), entry('committee_pay', 1000, '2026-01-03', { id: 'c1', action: 'cpay', accountId: 'hbl', committeeId: 'c' }),
    entry('invest', 2000, '2026-01-04', { id: 'i1', action: 'invest', accountId: 'hbl', investmentId: 'i' })],
});

test('a new entry starts as spending, and needs a category before it is saved', async () => {
  const { page, errors } = await openApp(baseData());
  await openNewEntry(page);
  await page.fill('#f-amount', '2500');
  assert.equal(await page.inputValue('#f-amount'), '2,500');
  assert.equal(await page.locator('#sheet [data-set="categoryId"][aria-pressed="true"]').count(), 0, 'no category is guessed');
  await submit(page);
  assert.match(await page.textContent('#toast'), /Choose what it was for/);
  assert.equal((await entries(page)).length, 0);
  await page.click('#sheet [data-v="groceries"]');
  await submit(page);
  const [e] = await entries(page);
  assert.deepEqual([e.type, e.action, e.method, e.categoryId, e.amount, e.accountId], ['expense', 'pos', 'pos', 'groceries', 2500, 'hbl']);
  assert.deepEqual(errors, []);
});

test('received and moved money must be picked too, and changing the kind clears the earlier pick', async () => {
  const { page } = await openApp(baseData());
  for (const [mode, action, msg] of [['received', 'salary', /what you received/], ['moved', 'atm', /where the money went/]]) {
    await openNewEntry(page);
    await page.fill('#f-amount', '100');
    await page.click(`#sheet [data-v="${mode}"]`);
    await submit(page);
    assert.match(await page.textContent('#toast'), msg);
    await page.click(`#sheet [data-v="${action}"]`);
    await submit(page);
    assert.equal(await sheetOpen(page), false);
  }
  const got = await entries(page);
  assert.deepEqual(got.map(e => [e.type, e.toAccountId]), [['income', undefined], ['transfer', 'cash']]);
  await openNewEntry(page);
  await pickAction(page, 'atm');
  await page.click('#sheet [data-v="spent"]');
  assert.equal(await page.innerText('#sheet button[type="submit"]'), 'Add expense');
});

test('cash: spending has no payment method, and an ATM withdrawal switches to the bank', async () => {
  const { page } = await openApp(baseData({ settings: { openingDate: '2026-01-01', setupDone: true, welcomeSeen: true, lastAccount: 'cash' } }));
  await openNewEntry(page);
  assert.equal(await page.locator('#sheet [data-open="method"]').count(), 0);
  await page.fill('#f-amount', '300');
  await pickAction(page, 'atm');
  await submit(page);
  await page.evaluate(() => { db.settings.lastAccount = 'cash'; });
  await openNewEntry(page);
  await page.fill('#f-amount', '50');
  await page.click('#sheet [data-v="groceries"]');
  await submit(page);
  assert.deepEqual((await entries(page)).map(e => [e.action, e.accountId, e.toAccountId]), [['atm', 'hbl', 'cash'], ['spend', 'cash', undefined]]);
});

test('with several committees one must be picked', async () => {
  const d = savings(); d.committees.push({ ...d.committees[0], id: 'c2', name: 'Family' });
  const { page } = await openApp(d);
  await openNewEntry(page);
  await page.fill('#f-amount', '1000');
  await pickAction(page, 'cpay');
  await submit(page);
  assert.match(await page.textContent('#toast'), /Choose the committee/);
  await page.click('#sheet [data-v="c2"]');
  await submit(page);
  assert.equal((await entries(page)).at(-1).committeeId, 'c2');
});

test('editing keeps every part of an entry, also one from an old backup that does not say its action', async () => {
  const old = [entry('expense', 1234.5, '2026-01-05', { id: 'o1', method: 'online', accountId: 'hbl', categoryId: 'other', note: 'Shoes' }),
    entry('income', 9000, '2026-01-06', { id: 'o2', source: 'transfer', accountId: 'hbl' }), entry('transfer', 700, '2026-01-07', { id: 'o3', method: 'own', accountId: 'cash', toAccountId: 'hbl' })];
  const { page } = await openApp(baseData({ entries: old }));
  const before = await entries(page);
  for (const { id } of old) {
    await page.evaluate(x => entryForm(db.entries.find(e => e.id === x)), id);
    await submit(page);
  }
  const strip = l => l.map(({ action, ...e }) => e);
  const now = await entries(page);
  assert.deepEqual(strip(now), strip(before));
  assert.deepEqual(now.map(e => e.action), ['online', 'received', 'move']);
});

test('leaving a form with typed text asks first; an untouched one just closes', async () => {
  const { page, dialogs } = await openApp(baseData(), { autoAccept: false });
  await openNewEntry(page);
  await page.fill('#f-amount', '99');
  await page.mouse.click(5, 5); // outside the sheet
  await page.keyboard.press('Escape');
  await page.goBack().catch(() => {});
  await page.waitForTimeout(100);
  assert.equal(dialogs.length, 3);
  assert.ok(await sheetOpen(page));
  assert.equal(await page.inputValue('#f-amount'), '99');
  await page.fill('#f-amount', '99'); await page.click('#sheet [data-v="groceries"]'); await submit(page);
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => history.state), null, 'no leftover step for the back gesture');
  await openNewEntry(page);
  await page.mouse.click(5, 5);
  assert.equal(await sheetOpen(page), false);
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => history.state), null);
  assert.equal(dialogs.length, 3);
});

test('an entry opened from a person, committee or investment returns there', async () => {
  const { page } = await openApp(savings());
  for (const [open, id, title] of [["personDetail('p')", 'l1', 'Ahmed'], ["committeeDetail('c')", 'c1', 'Office'], ["investmentDetail('i')", 'i1', 'Fund']]) {
    await page.evaluate(open);
    await page.click(`#sheet [data-edit="${id}"]`);
    await submit(page);
    assert.match(await page.innerText('#sheet h3'), new RegExp(title));
    await page.click('#sheet [data-act]');
    await page.click('#sheet [data-close]');
    assert.match(await page.innerText('#sheet h3'), new RegExp(title));
    await page.click('#sheet [data-close]');
    assert.equal(await sheetOpen(page), false);
    await page.waitForTimeout(60);
  }
});

test('deleting the committee itself closes everything and leaves no stray back step', async () => {
  const d = savings(); d.entries = [];
  const { page } = await openApp(d);
  await page.evaluate(() => committeeDetail('c'));
  await page.click('#sheet [data-editcom]');
  await page.click('#sheet [data-delcom]');
  await page.waitForTimeout(100);
  assert.equal(await sheetOpen(page), false);
  assert.equal(await page.evaluate(() => history.state), null);
});

test('Undo removes an added entry with its new person, and brings back a deleted one', async () => {
  const { page } = await openApp(baseData());
  await openNewEntry(page);
  await page.fill('#f-amount', '400');
  await pickAction(page, 'lend');
  await page.fill('#f-newperson', 'Bilal');
  await submit(page);
  assert.equal((await entries(page)).length, 1);
  await page.click('#toast button');
  assert.deepEqual(await page.evaluate(() => [db.entries.length, db.people.length]), [0, 0]);
  await openNewEntry(page);
  await page.fill('#f-amount', '400');
  await page.click('#sheet [data-v="groceries"]');
  await submit(page);
  const before = await entries(page);
  await page.evaluate(() => entryForm(db.entries[0]));
  await page.click('#sheet [data-del]');
  assert.equal((await entries(page)).length, 0);
  await page.click('#toast button');
  assert.deepEqual(await entries(page), before);
  assert.equal(await page.evaluate(() => db.trash.length), 0);
});

test('typing in the middle of an amount keeps the cursor in place', async () => {
  const { page } = await openApp(baseData());
  await openNewEntry(page);
  await page.keyboard.type('1234567.5');
  assert.equal(await page.inputValue('#f-amount'), '1,234,567.5');
  await page.evaluate(() => document.querySelector('#f-amount').setSelectionRange(2, 2)); // after "1,"
  await page.keyboard.type('9');
  assert.equal(await page.inputValue('#f-amount'), '19,234,567.5');
  assert.equal(await page.evaluate(() => document.querySelector('#f-amount').selectionStart), 2);
});

test('the main button stays in view on a small phone, in light and dark, and its text is readable', async () => {
  for (const colorScheme of ['light', 'dark']) {
    const { page } = await openApp(baseData());
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 320, height: 480 });
    await openNewEntry(page);
    const r = await page.evaluate(() => {
      const b = document.querySelector('#sheet [type="submit"]'), q = b.getBoundingClientRect();
      const lum = c => c.match(/\d+/g).slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
      return { bottom: q.bottom, wide: document.documentElement.scrollWidth, sheetWide: document.querySelector('#sheet').scrollWidth, contrast: 1.05 / (lum(getComputedStyle(b).backgroundColor) + 0.05) };
    });
    assert.ok(r.bottom <= 480, 'button in view');
    assert.ok(r.wide <= 320 && r.sheetWide <= 320, 'nothing sticks out sideways');
    assert.ok(r.contrast >= 4.5, `${colorScheme} contrast ${r.contrast}`);
  }
});

test('with large text on the phone, category names and the greeting are not cut', async () => {
  const { page, context } = await openApp(baseData());
  const columns = () => page.$eval('.cat-grid', g => getComputedStyle(g).gridTemplateColumns.split(' ').length);
  await page.setViewportSize({ width: 360, height: 740 });
  for (const [size, cols] of [[16, 4], [18, 4], [21, 3], [26, 2]]) {
    await page.evaluate(n => { document.documentElement.style.fontSize = n + 'px'; checkTextSize(); entryForm(); }, size);
    assert.equal(await columns(), cols, size + 'px');
    const cut = await page.evaluate(() => {
      const wide = sel => [...document.querySelectorAll(sel)].filter(x => x.scrollWidth > x.clientWidth + 1).map(x => x.textContent);
      const title = document.querySelector('#title');
      // The longest greeting, whatever the time of day and in a wide font
      title.textContent = 'Good afternoon';
      title.style.letterSpacing = '.06em';
      return wide('.cat-tile span, #title');
    });
    assert.deepEqual(cut, [], size + 'px');
    await page.evaluate(() => closeSheet());
  }
  await context.close();
});

/** Where the field being typed in is, against the part of the sheet that shows between its title and Save button. */
const typedField = page => page.evaluate(() => {
  const box = x => x.getBoundingClientRect(), s = document.querySelector('#sheet'), f = box(document.activeElement);
  return { id: document.activeElement.id, top: f.top, bottom: f.bottom, from: box(s.querySelector('.sheet-head')).bottom, to: box(s.querySelector('.sheet-foot')).top, end: box(s).bottom, start: box(s).top };
});
const inView = f => f.top >= f.from && f.bottom <= f.to;

test('the note stays in view above the Save button when the keyboard opens', async () => {
  for (const [width, height, left] of [[390, 844, 480], [320, 640, 340]]) {
    const { page } = await openApp(baseData());
    await page.setViewportSize({ width, height });
    await openNewEntry(page);
    await page.click('#f-note');
    await page.setViewportSize({ width, height: left }); // the keyboard makes the page shorter
    await page.waitForTimeout(150);
    const f = await typedField(page);
    assert.equal(f.id, 'f-note');
    assert.ok(inView(f), `${width} px: ${JSON.stringify(f)}`);
    await page.keyboard.type('Imtiaz');
    assert.equal(await page.inputValue('#f-note'), 'Imtiaz');
    // Moving between fields with the keyboard already open
    await page.evaluate(() => document.querySelector('#f-amount').focus());
    await page.waitForTimeout(100);
    assert.ok(inView(await typedField(page)), 'amount in view');
    await page.evaluate(() => document.querySelector('#f-note').focus({ preventScroll: true }));
    await page.waitForTimeout(100);
    assert.ok(inView(await typedField(page)), 'note in view again');
  }
});

test('the sheet moves above a keyboard that is laid over the page, and back down after', async () => {
  const { page } = await openApp(baseData());
  await page.setViewportSize({ width: 390, height: 844 });
  await openNewEntry(page);
  await page.click('#f-note');
  const keyboard = (height, offsetTop = 0) => page.evaluate(([height, offsetTop]) => {
    Object.defineProperty(visualViewport, 'height', { value: height, configurable: true });
    Object.defineProperty(visualViewport, 'offsetTop', { value: offsetTop, configurable: true });
    visualViewport.dispatchEvent(new Event('resize'));
  }, [height, offsetTop]);
  await keyboard(500);
  let f = await typedField(page);
  assert.equal(f.end, 500);
  assert.ok(inView(f), JSON.stringify(f));
  await keyboard(500, 200); // the phone has also moved the page up
  f = await typedField(page);
  assert.equal(f.end, 700);
  assert.ok(f.start >= 200 && inView(f), JSON.stringify(f));
  await keyboard(844);
  assert.equal((await typedField(page)).end, 844);
});
