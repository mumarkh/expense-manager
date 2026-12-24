'use strict';
// The monthly account statement: its figures must add up, and it must be safe to email.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, entry, teardown } = require('./helpers');

after(teardown);

const data = (more = {}) => baseData({ entries: [
  entry('expense', 1000, '2026-10-31', { accountId: 'hbl', categoryId: 'groceries', method: 'pos' }),
  entry('income', 50000, '2026-11-01', { accountId: 'hbl', source: 'salary' }),
  entry('transfer', 20000, '2026-11-02', { accountId: 'hbl', toAccountId: 'cash', method: 'atm' }),
  entry('expense', 7000, '2026-11-30', { accountId: 'cash', categoryId: 'groceries', method: 'cash', note: '<img src=x onerror=alert(1)>' }),
  entry('expense', 900, '2026-12-01', { accountId: 'hbl', categoryId: 'groceries', method: 'pos' }),
], ...more });

test('accounts add up to the totals, leaving out moves between own accounts', async () => {
  const { page, context, errors } = await openApp(data());
  const s = await page.evaluate(() => {
    const m = monthStatement('2026-11');
    return { all: [m.all.opening, m.all.moneyIn, m.all.moneyOut, m.all.closing], own: m.ownTransfers,
      accounts: m.accounts.map(a => [a.opening, a.moneyIn, a.moneyOut, a.closing, a.rows.length]) };
  });
  assert.deepEqual(s.accounts, [[99000, 50000, 20000, 129000, 2], [5000, 20000, 7000, 18000, 2]]);
  assert.deepEqual(s.all, [104000, 50000, 7000, 147000]);
  assert.equal(s.own, 20000);
  await context.close();
  assert.deepEqual(errors, []);
});

test('investments use the value known at month end', async () => {
  const { page, context } = await openApp(baseData({
    investments: [{ id: 'i', name: 'Fund', kind: 'Mutual fund' }],
    entries: [entry('invest', 1000, '2026-06-05', { accountId: 'hbl', investmentId: 'i' }), entry('invest', 1000, '2026-12-05', { accountId: 'hbl', investmentId: 'i' })],
    valuations: [{ id: 'a', investmentId: 'i', date: '2026-11-30', value: 1100, createdAt: '2026-11-30T00:00:00Z' }, { id: 'b', investmentId: 'i', date: '2026-12-10', value: 500, createdAt: '2026-12-10T00:00:00Z' }],
  }));
  const [i] = await page.evaluate(() => monthStatement('2026-11').investments);
  assert.deepEqual([i.put, i.value, i.status], [1000, 1100, 'growing']);
  await context.close();
});

test('the email shows the starting date and escapes what you typed', async () => {
  const { page, context } = await openApp(data({ entries: data().entries.slice(1), settings: { openingDate: '2026-11-01', setupDone: true, welcomeSeen: true } }));
  const html = await page.evaluate(() => { db.settings.openingDate = '2026-11-12'; return statementHtml(statementLayout(monthStatement('2026-11'), { email: '"><b>x' })); });
  assert.match(html, /12 to 30 Nov 2026/);
  assert.doesNotMatch(html, /<img|<b>x|<script/);
  assert.match(html, /&lt;img src=x/);
  await context.close();
});

test('the PDF repeats the header on every page, and handles long lists, long notes and Urdu', async () => {
  const entries = Array.from({ length: 120 }, (_, i) => entry('expense', 10 + i, `2026-11-${String(1 + i % 30).padStart(2, '0')}`,
    { accountId: 'hbl', categoryId: 'groceries', method: 'pos', note: i === 5 ? 'سبزی اور پھل' : i === 6 ? 'x'.repeat(200) : `Item (${i}) \\ shop` }));
  const { page, context, errors } = await openApp(baseData({ entries }));
  const pdf = await page.evaluate(() => statementPdf(statementLayout(monthStatement('2026-11'), { email: 'me@example.com' })));
  assert.match(pdf, /^[\x0a\x20-\x7e]*$/, 'plain ASCII, so it survives being sent as text');
  const pages = pdf.split('/Type /Page /Parent').slice(1);
  assert.ok(pages.length >= 4);
  pages.forEach((p, i) => {
    assert.match(p, /\(Account statement\) Tj/);
    assert.match(p, /\(1 to 30 Nov 2026\) Tj/);
    assert.ok(p.includes(`(Page ${i + 1} of ${pages.length}) Tj`));
  });
  assert.match(pages[2], /\(HBL \\\(continued\\\)\) Tj/);
  assert.equal((pdf.match(/\/Subtype \/Image/g) || []).length, 1, 'only the Urdu note needs a picture');
  // Every entry is there, and every object is where the file's index says it is.
  for (let i = 0; i < 120; i++) if (i !== 5 && i !== 6) assert.ok(pdf.includes(`(Item \\(${i}\\) \\\\ shop) Tj`), `entry ${i}`);
  const offsets = [...pdf.matchAll(/^(\d{10}) 00000 n $/gm)].map(m => Number(m[1]));
  offsets.forEach((o, i) => assert.ok(pdf.startsWith(`${i + 1} 0 obj`, o)));
  await context.close();
  assert.deepEqual(errors, []);
});

test('spending shows as blocks, four to a row, with neighbours in different shades', async () => {
  const ids = ['home', 'groceries', 'renovation', 'utilities', 'transport'];
  const { page, context } = await openApp(baseData({ entries: ids.map((id, i) =>
    entry('expense', [60000, 25000, 10000, 4900, 100][i], '2026-11-10', { accountId: 'hbl', categoryId: id, method: 'pos' })) }));
  const r = await page.evaluate(() => {
    const l = statementLayout(monthStatement('2026-11')), s = l.sections.find(x => x.blocks);
    return { note: s.note, blocks: s.blocks, dark: blockRows(s.blocks).map(row => row.map(b => b && b.dark)), pdf: statementPdf(l), html: statementHtml(l) };
  });
  assert.equal(r.note, 'Total spent 100,000');
  assert.deepEqual(r.blocks.map(b => [b.value, b.sub]), [['60,000', '60%'], ['25,000', '25%'], ['10,000', '10%'], ['4,900', '5%'], ['100', '<1%']]);
  assert.deepEqual(r.dark, [[true, false, true, false], [false, null, null, null]]);
  for (const b of r.blocks) assert.ok(r.pdf.includes(`(${b.label.replace(/[()]/g, '\\$&')}) Tj`) && r.html.includes(b.label.replace('&', '&amp;')), b.label);
  // The share is large and bold at the side, on the level of the name and amount.
  const at = t => { const m = r.pdf.match(new RegExp(`/(F\\d) ([\\d.]+) Tf [\\d. ]+ rg ([\\d.]+) ([\\d.]+) Td \\(${t}\\) Tj`)); return { font: m[1], size: +m[2], x: +m[3], y: +m[4] }; };
  const share = at('60%'), amount = at('60,000'), name = at('Home \\\\\\(general\\\\\\)');
  assert.deepEqual([share.font, share.size], ['F2', 18]);
  assert.ok(share.x > amount.x + 40 && share.y < name.y && share.y >= amount.y - 1, JSON.stringify({ share, amount, name }));
  await context.close();
});
