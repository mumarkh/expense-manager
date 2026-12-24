'use strict';
// Security: script injection (XSS) through every text field and through backup files,
// SQL-style payloads, prototype pollution, content security policy and the service worker.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openApp, openNewEntry, pickAction, baseData, entry, importFile, teardown, openSettings } = require('./helpers');

after(teardown);
const ROOT = path.resolve(__dirname, '..');

// Each payload sets window.__xss if it ever runs.
const XSS = [
  '<img src=x onerror="window.__xss=1">',
  '"><svg onload="window.__xss=1">',
  "'><img src=x onerror=window.__xss=1>",
  '<script>window.__xss=1</script>',
  '</textarea><iframe srcdoc="<script>parent.__xss=1</script>">',
  '<a href="javascript:window.__xss=1">x</a>',
  '${window.__xss=1}',
  '{{constructor.constructor("window.__xss=1")()}}',
  '<style>@import "https://evil.example/x.css";</style>',
  '&lt;img src=x onerror=window.__xss=1&gt;',
];
// SQL injection does not apply (no database), but these must be stored and shown as plain text.
const SQL = [
  "'; DROP TABLE entries; --",
  "' OR '1'='1",
  '1; DELETE FROM accounts WHERE 1=1',
  "admin'--",
  '" UNION SELECT password FROM users --',
  "Robert'); DROP TABLE Students;--",
];
const PAYLOADS = [...XSS, ...SQL];

/** Fails if any payload ran or left a live element behind. */
async function assertClean(page, label) {
  const r = await page.evaluate(() => ({
    xss: window.__xss,
    els: [...document.querySelectorAll('#view img, #view svg, #view script, #view iframe, #view a[href], #view style, #sheet img, #sheet svg, #sheet script, #sheet iframe, #sheet a[href], #sheet style')].map(e => e.outerHTML.slice(0, 80)),
  }));
  assert.equal(r.xss, undefined, `${label}: a payload ran`);
  assert.deepEqual(r.els, [], `${label}: a payload became a real element`);
}
const visitAll = async page => {
  for (const tab of ['home', 'history', 'reports', 'invest', 'settings']) {
    await page.click(`.tabs button[data-tab="${tab}"]`);
    await assertClean(page, tab);
    if (tab !== 'reports') continue;
    for (const fold of ['method', 'acc']) if (await page.$(`[data-repopen="${fold}"]`)) { await page.click(`[data-repopen="${fold}"]`); await assertClean(page, 'paid ' + fold); }
    for (const view of ['compared', 'savings', 'spending']) { await page.click(`[data-repview="${view}"]`); await assertClean(page, view); }
  }
};

/** A backup where every text field holds a payload. */
function hostileBackup(p) {
  return baseData({
    accounts: [
      { id: p, name: p, kind: 'bank', emoji: p, opening: p, number: p },
      { id: 'cash', name: p, kind: 'cash', emoji: p, opening: 0 },
    ],
    categories: [{ id: p, name: p, emoji: p, color: p }],
    people: [{ id: p, name: p }],
    committees: [{ id: p, name: p, installment: 1000, months: p, payoutTurn: p, startMonth: p }],
    investments: [{ id: p, name: p, kind: p }],
    valuations: [{ id: p, investmentId: p, date: '2026-12-02', value: 5, createdAt: p }],
    entries: [
      entry('expense', 50, '2026-12-01', { id: 'x1', accountId: p, categoryId: p, note: p, method: p, action: p, source: p, origin: p, ref: p }),
      entry('income', 500, '2026-12-01', { id: 'x2', accountId: p, note: p, action: p, source: p }),
      entry('transfer', 50, '2026-12-01', { id: 'x3', accountId: p, toAccountId: 'cash', note: p, method: 'atm' }),
      entry('lend', 50, '2026-12-01', { id: 'x4', accountId: p, personId: p, note: p }),
      entry('committee_pay', 50, '2026-12-01', { id: 'x5', accountId: p, committeeId: p, note: p }),
      entry('invest', 50, '2026-12-01', { id: 'x6', accountId: p, investmentId: p, note: p }),
      entry(p, 50, '2026-12-01', { id: 'x7' }),
    ],
    recurring: [{ id: p, name: p, action: 'sendpay', amount: 50, accountId: p, categoryId: p, committeeId: p, every: p, day: p, month: p, remind: p, next: '2026-12-01', snooze: p, createdAt: p }],
    settings: { openingDate: p, setupDone: true, welcomeSeen: true, lastAccount: p },
    updatedAt: p,
  });
}

test('hostile backup: no payload runs on any screen or detail sheet', async () => {
  for (const p of PAYLOADS) {
    const { page, context, errors } = await openApp(baseData());
    await importFile(page, hostileBackup(p));
    assert.equal(await page.evaluate(() => db.entries.length), 6, 'readable entries were restored');
    await visitAll(page);
    // Open every detail sheet and the edit forms.
    await page.click('.tabs button[data-tab="invest"]');
    for (const sel of ['[data-person]', '[data-com]', '[data-inv]']) {
      await page.click(sel); await assertClean(page, sel);
      await page.click('#sheet [data-close]');
    }
    await page.click('.tabs button[data-tab="history"]');
    if (await page.$('[data-alldays="open"]')) await page.click('[data-alldays]');
    for (const id of ['x1', 'x2', 'x3', 'x4', 'x5', 'x6']) {
      await page.click(`[data-edit="${id}"]`); await assertClean(page, 'edit ' + id);
      await page.click('#sheet [data-close]');
    }
    await openSettings(page, 'accounts');
    await page.click('[data-acct]'); await assertClean(page, 'account form');
    await page.click('#sheet [data-close]');
    await openSettings(page, 'categories');
    await page.click('[data-cat]'); await assertClean(page, 'category form');
    await page.click('#sheet [data-close]');
    await page.click('.tabs button[data-tab="settings"]');
    await page.click('[data-recurring]'); await assertClean(page, 'recurring list');
    await page.click('#sheet [data-item]'); await assertClean(page, 'recurring confirm');
    await page.click('#sheet [data-edititem]'); await assertClean(page, 'recurring form');
    await page.click('#sheet [data-close]'); // back to the list
    await page.click('#sheet [data-close]');
    await openSettings(page, 'accounts');
    await page.click('[data-setup]'); await assertClean(page, 'setup form');
    assert.deepEqual(errors, [], 'no crash for ' + p);
    await context.close();
  }
});

test('payloads typed into every form are saved as plain text and shown as text', async () => {
  for (const p of PAYLOADS) {
    const { page, context, errors } = await openApp(baseData());
    page.setDefaultTimeout(5000);
    try { await typeEverywhere(page, p, errors); } catch (e) { e.message = `payload ${JSON.stringify(p)}: ` + e.message; throw e; } finally { await context.close(); }
  }
});
/** Submits the open form and waits for it to close; reports the message shown if it stays open. */
async function submit(page) {
  await page.click('#sheet button[type="submit"]');
  try { await page.waitForSelector('#sheet', { state: 'hidden', timeout: 3000 }); }
  catch (e) { throw new Error('form stayed open, message: ' + await page.textContent('#toast')); }
}
async function typeEverywhere(page, p, errors) {
  {
    // Entry note
    await openNewEntry(page);
    await page.fill('#f-amount', '100');
    await pickAction(page, 'pos');
    await page.fill('#f-note', p);
    await submit(page);
    // Lend to a new person named with the payload
    await openNewEntry(page);
    await page.fill('#f-amount', '100');
    await pickAction(page, 'lend');
    await page.fill('#f-newperson', p.slice(0, 40));
    await submit(page);
    // Account (name + icon), category (name + icon)
    await openSettings(page, 'accounts');
    await page.click('[data-newacct]');
    await page.fill('#a-name', p.slice(0, 30)); await page.fill('#a-emoji', p.slice(0, 4));
    await submit(page);
    await openSettings(page, 'categories');
    await page.click('[data-newcat]');
    await page.fill('#c-name', p.slice(0, 40)); await page.fill('#c-emoji', p.slice(0, 4));
    await submit(page);
    // Committee and investment names
    await page.click('.tabs button[data-tab="invest"]');
    await page.click('[data-newcom]');
    await page.fill('#m-name', p.slice(0, 40)); await page.fill('#m-inst', '1000');
    await submit(page);
    await page.click('[data-newinv]');
    await page.fill('#i-name', p.slice(0, 60));
    await page.click('#sheet button[type="submit"]');
    await page.waitForSelector('#sheet #f-amount'); // next step: record the money put in
    await page.click('#sheet [data-close]');

    const saved = await page.evaluate(() => ({ note: db.entries[0].note, person: db.people[0].name, acc: db.accounts.at(-1).name, cat: db.categories.at(-1).name, com: db.committees[0].name, inv: db.investments[0].name }));
    assert.equal(saved.note, p.trim(), 'note kept verbatim');
    assert.equal(saved.com, p.slice(0, 40).trim());
    await visitAll(page);
    await page.click('.tabs button[data-tab="history"]');
    assert.ok((await page.innerText('#view')).includes(p.trim().slice(0, 30)), 'payload is shown as text');
    assert.deepEqual(errors, []);
  }
}

test('SQL-style text in amount fields is rejected, not stored', async () => {
  const { page, context } = await openApp(baseData());
  for (const p of SQL) {
    await openNewEntry(page);
    await page.fill('#f-amount', p);
    await page.click('#sheet button[type="submit"]');
    await page.click('#sheet [data-close]');
  }
  assert.equal(await page.evaluate(() => db.entries.length), 0);
  await context.close();
});

test('prototype pollution through a backup file has no effect', async () => {
  const { page, context, errors } = await openApp(baseData());
  const text = JSON.stringify(baseData({ entries: [entry('expense', 10, '2026-12-01', { accountId: 'hbl', categoryId: 'home' })] }))
    .replace('{"version":2,', '{"version":2,"__proto__":{"polluted":"top"},"constructor":{"prototype":{"polluted":"ctor"}},')
    .replace('"settings":{', '"settings":{"__proto__":{"polluted":"settings","isAdmin":true},')
    .replace('"note":""', '"note":"","__proto__":{"polluted":"entry","type":"income"}');
  await importFile(page, text);
  const r = await page.evaluate(() => ({ plain: ({}).polluted, arr: [].polluted, admin: ({}).isAdmin, n: db.entries.length, type: db.entries[0].type, keys: Object.keys(db.settings) }));
  assert.equal(r.plain, undefined); assert.equal(r.arr, undefined); assert.equal(r.admin, undefined);
  assert.equal(r.n, 1); assert.equal(r.type, 'expense');
  assert.deepEqual(r.keys.sort(), ['lastAccount', 'openingDate', 'setupDone', 'welcomeSeen']);
  assert.deepEqual(errors, []);
  await context.close();
});

test('hostile data already in storage is cleaned when the app opens', async () => {
  const { page, context, errors } = await openApp(hostileBackup('<img src=x onerror="window.__xss=1">'));
  await visitAll(page);
  assert.deepEqual(errors, []);
  await context.close();
});

test('unreadable saved data is kept aside, not overwritten', async () => {
  const { page, context } = await openApp('{"broken json');
  const r = await page.evaluate(() => localStorage.getItem('expense-manager-v1-unreadable'));
  // openApp stores the seed with JSON.stringify, so the stored value is a JSON string, which is not a backup object.
  assert.ok(r, 'a copy of the unreadable data is kept');
  await context.close();
});

test('content security policy blocks inline scripts and outside connections', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.match(html, /script-src 'self'[;"]/);
  assert.match(html, /connect-src 'self' https:\/\/script\.google\.com https:\/\/script\.googleusercontent\.com;/, 'only the user\'s own Google script can be reached');
  assert.match(html, /object-src 'none'/);
  assert.match(html, /base-uri 'none'/);
  assert.doesNotMatch(html, /unsafe-eval/);
  const { page, context } = await openApp(baseData());
  const r = await page.evaluate(async () => {
    const d = document.createElement('div');
    d.innerHTML = '<img src="data:," onerror="window.__inline=1">';
    document.body.appendChild(d);
    let fetchBlocked = false;
    try { await fetch('https://example.com/'); } catch (e) { fetchBlocked = true; }
    await new Promise(r => setTimeout(r, 200));
    return { inline: window.__inline, fetchBlocked };
  });
  assert.equal(r.inline, undefined, 'inline event handlers do not run');
  assert.equal(r.fetchBlocked, true, 'cannot send data to other sites');
  await context.close();
});

test('no third-party code, trackers or remote resources are loaded', () => {
  for (const f of ['app.js', 'recurring.js', 'borrow.js', 'cards.js', 'zakat.js', 'backup.js', 'budgets.js', 'returns.js', 'search.js', 'drive-backup.js', 'lock.js', 'statement.js', 'statement-pdf.js', 'statement-mail.js', 'sw.js', 'styles.css', 'manifest.webmanifest']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const urls = src.match(/https?:\/\/[^\s'")]+/g) || [];
    assert.deepEqual(urls, [], `${f} references outside URLs`);
  }
  // The page itself may only name Google Scripts, as a place the content security policy allows it to contact.
  const page = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/connect-src [^;]*;/, '');
  assert.deepEqual(page.match(/https?:\/\/[^\s'")]+/g) || [], []);
});

test('service worker only caches this site, GET requests, and successful responses', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.match(sw, /e\.request\.method !== 'GET'/);
  assert.match(sw, /origin !== location\.origin/);
  assert.match(sw, /if \(res\.ok\)/);
  assert.match(sw, /k !== CACHE/, 'old caches are removed on update');
  const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  assert.match(app, /serviceWorker\.register\('sw\.js'\)/, 'registered with a relative path, so its scope is the app folder only');
});

test('no use of eval, new Function, document.write or string timers in the app', () => {
  const app = ['app.js', 'recurring.js', 'borrow.js', 'cards.js', 'zakat.js', 'backup.js', 'budgets.js', 'returns.js', 'search.js', 'drive-backup.js', 'lock.js'].map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  assert.doesNotMatch(app, /\beval\(|new Function\(|document\.write|setTimeout\(\s*['"`]/);
});
