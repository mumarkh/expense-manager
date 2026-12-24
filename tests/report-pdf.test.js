'use strict';
// Reports > Month > Export as PDF: when it is offered, what it says, and saving or sharing it.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { openApp, baseData, entry, teardown } = require('./helpers');

after(teardown);

const buy = (amount, date, categoryId = 'groceries', more = {}) => entry('expense', amount, date, { accountId: 'hbl', categoryId, method: 'pos', ...more });
const data = () => baseData({ entries: [
  buy(4000, '2026-02-10'), buy(1000, '2026-02-11', 'transport'),
  entry('income', 50000, '2026-03-01', { accountId: 'hbl', source: 'salary' }),
  buy(6000, '2026-03-10'), buy(2000, '2026-03-31', 'utilities', { accountId: 'cash', method: 'cash', note: 'Bijli bill' }),
  buy(700, '2026-04-01'),
] });

const noShare = () => { delete window.showSaveFilePicker; Object.defineProperty(navigator, 'canShare', { value: undefined }); };
/** Opens the report for March 2026. */
async function open(stub = noShare, d = data()) {
  const app = await openApp(d, { beforeLoad: p => p.addInitScript(stub) });
  await app.page.click('.tabs button[data-tab="reports"]');
  await app.page.evaluate(() => { ui.reportAnchor = new Date(2026, 2, 15); render(); });
  return app;
}

test('offered for a month with entries, not for a week, a year or an empty month', async () => {
  const { page, context, errors } = await open();
  const button = page.locator('[data-reportpdf]');
  assert.equal(await button.innerText(), 'Export March 2026 as PDF');
  await page.evaluate(() => { ui.reportAnchor = new Date(2026, 0, 15); render(); });
  assert.equal(await button.count(), 0, 'no entries in January');
  for (const kind of ['week', 'year']) {
    await page.evaluate(k => { ui.reportKind = k; ui.reportAnchor = new Date(2026, 2, 10); render(); }, kind);
    assert.equal(await button.count(), 0, kind);
  }
  await context.close();
  assert.deepEqual(errors, []);
});

test('saves a PDF with the figures of that month only', async () => {
  const { page, context, errors } = await open();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-reportpdf]')]);
  assert.equal(download.suggestedFilename(), 'expense-report-2026-03.pdf');
  const pdf = fs.readFileSync(await download.path(), 'latin1');
  assert.match(pdf, /^%PDF-1\.4/);
  assert.match(pdf, /\/Title \(Monthly report, March 2026\)/);
  for (const t of ['Monthly report', '1 to 31 Mar 2026', 'Where your money went', 'Compared with February', 'How you paid', 'Paid from', 'Bijli bill']) assert.ok(pdf.includes(`(${t}) Tj`), t);
  assert.ok(!pdf.includes('(Account statement) Tj'));

  const l = await page.evaluate(() => reportLayout('2026-03'));
  const rows = title => l.sections.find(x => x.title === title).rows.map(r => r.cells.map(c => c.text ?? c));
  assert.deepEqual(l.summary.map(x => x.value), ['50,000', '8,000', '42,000', '142,000']);
  assert.deepEqual(rows('Compared with February').map(r => r.slice(1)), [['4,000', '6,000', '+2,000'], ['0', '2,000', '+2,000'], ['1,000', '0', '-1,000'], ['5,000', '8,000', '+3,000']]);
  assert.deepEqual(rows('How you paid'), [['POS / card', '75%', '6,000'], ['Cash', '25%', '2,000']]);
  assert.deepEqual(rows('Paid from').map(r => r[2]), ['6,000', '2,000']);
  await context.close();
  assert.deepEqual(errors, []);
});

test('leaves out the comparison when the month before has nothing, and works without spending', async () => {
  const { page, context } = await open(noShare, baseData({ entries: [entry('income', 500, '2026-03-05', { accountId: 'hbl', source: 'salary' })] }));
  const titles = await page.evaluate(() => { statementPdf(reportLayout('2026-03')); return reportLayout('2026-03').sections.map(x => x.title); });
  assert.deepEqual(titles.slice(0, 2), ['Your accounts', 'Saved and spent']);
  assert.ok(!titles.some(t => /Compared|paid|Paid/.test(t)));
  await context.close();
});

test('this month stops at today, unless it has entries dated ahead', async () => {
  const { page, context } = await open();
  const r = await page.evaluate(() => {
    const ym = today().slice(0, 7), end = isoDate(addDays(periodRange('month', new Date()).end, -1));
    db.entries.push({ ...db.entries[0], id: 'now', date: today() });
    const now = reportLayout(ym).period;
    db.entries.push({ ...db.entries[0], id: 'ahead', date: end });
    return { now, ahead: reportLayout(ym).period, day: Number(today().slice(8)), last: Number(end.slice(8)) };
  });
  assert.match(r.now, new RegExp(`^1 to ${r.day} `));
  assert.match(r.ahead, new RegExp(`^1 to ${r.last} `));
  await context.close();
});

test('where files can be shared, asks to save or share; cancelling keeps the choice open', async () => {
  const { page, context, errors, dialogs } = await open(() => {
    delete window.showSaveFilePicker;
    window.__cancel = true;
    Object.defineProperty(navigator, 'canShare', { value: () => true });
    Object.defineProperty(navigator, 'share', { value: async o => {
      if (window.__cancel) throw new DOMException('no', 'AbortError');
      window.__shared = [o.files[0].name, o.files[0].type, (await o.files[0].text()).slice(0, 5)];
    } });
  });
  await page.click('[data-reportpdf]');
  await page.click('#sheet [data-sharepdf]');
  await page.waitForTimeout(100);
  assert.equal(await page.isVisible('#sheet'), true);
  await page.evaluate(() => { window.__cancel = false; });
  await page.click('#sheet [data-sharepdf]');
  await page.waitForSelector('#sheet', { state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => window.__shared), ['expense-report-2026-03.pdf', 'application/pdf', '%PDF-']);
  await context.close();
  assert.deepEqual([errors, dialogs], [[], []]);
});

test('the Android app saves through the folder screen and shares the file', async () => {
  const { page, context, errors } = await open(() => {
    window.__calls = [];
    const plugin = extra => ({ addListener: () => Promise.resolve({ remove() {} }), ...extra });
    window.Capacitor = { isNativePlatform: () => true, Plugins: { App: plugin({}),
      Filesystem: { writeFile: async o => { window.__calls.push(['write', o.path, o.data.slice(0, 5)]); return { uri: 'file:///cache/' + o.path }; } },
      BackupFile: { save: async o => { window.__calls.push(['save', o.name]); return { status: 'saved', name: o.name, onDevice: true }; } },
      Share: { share: async o => { window.__calls.push(['share', o.files[0]]); return {}; } } } };
  });
  const name = 'expense-report-2026-03.pdf';
  for (const how of ['savepdf', 'sharepdf']) {
    await page.click('[data-reportpdf]');
    await page.click(`#sheet [data-${how}]`);
    await page.waitForSelector('#sheet', { state: 'hidden' });
  }
  assert.deepEqual(await page.evaluate(() => window.__calls), [['write', name, '%PDF-'], ['save', name], ['write', name, '%PDF-'], ['share', 'file:///cache/' + name]]);
  await context.close();
  assert.deepEqual(errors, []);
});

test('typed text cannot add commands to the PDF, and exporting sends nothing out', async () => {
  const evil = ') Tj ET endstream endobj << /JS (app.alert(1)) >> \\';
  const d = baseData({ entries: [buy(50, '2026-03-05', 'groceries', { note: evil })] });
  d.accounts[0].name = '\\) /URI (x)';
  const { page, context, errors, dialogs } = await open(noShare, d);
  const requests = [];
  page.on('request', r => { if (!r.url().startsWith('blob:')) requests.push(r.url()); });
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-reportpdf]')]);
  const pdf = fs.readFileSync(await download.path(), 'latin1');
  assert.ok(pdf.includes('\\) Tj ET endstream'), 'the note is there, with its brackets escaped');
  const commands = pdf.replace(/\((?:\\.|[^\\()])*\)/g, '()'); // the file without its text
  assert.doesNotMatch(commands, /\/JS|\/JavaScript|\/URI|\/OpenAction|\/Launch/);
  assert.equal(commands.match(/^endstream$/gm).length, commands.match(/^stream$/gm).length);
  await context.close();
  assert.deepEqual([requests, errors, dialogs], [[], [], []]);
});

test('a month with 1,000 entries among 5,000 exports quickly', async () => {
  const entries = Array.from({ length: 5000 }, (_, i) => buy(10 + i, `2026-0${i % 5 ? 2 : 3}-${String(1 + i % 28).padStart(2, '0')}`, 'groceries', { note: 'Shop ' + i }));
  const { page, context } = await open(noShare, baseData({ entries }));
  const ms = await page.evaluate(() => { const t = performance.now(); statementPdf(reportLayout('2026-03')); return performance.now() - t; });
  assert.ok(ms < 2000, `took ${Math.round(ms)} ms`);
  await context.close();
});
