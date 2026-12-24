'use strict';
// Emailing the statement: the app's side (with Google's address answered by the test),
// and the Google script itself run against small stand-ins for Google's services.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { openApp, openNewEntry, pickAction, baseData, teardown, openSettings } = require('./helpers');

after(teardown);

const URL_OK = 'https://script.google.com/macros/s/AKfycb_test-1/exec';
const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'google', 'monthly-statement.gs'), 'utf8');

/** Opens the app with Google's script answered here. `answer.fail` makes it unreachable. */
async function openWithScript() {
  const calls = [], answer = { fail: false };
  const app = await openApp(baseData(), { beforeLoad: page => page.route('https://script.google.com/**', route => {
    if (answer.fail) return route.abort();
    calls.push(JSON.parse(route.request().postData()));
    return route.fulfill({ json: { ok: true }, headers: { 'access-control-allow-origin': '*' } });
  }) });
  await openSettings(app.page, 'statement');
  const connect = async (url, email) => {
    await app.page.click('[data-mailsetup]');
    while (await app.page.isVisible('[data-stepnext]')) await app.page.click('[data-stepnext]');
    await app.page.fill('#m-url', url); await app.page.fill('#m-email', email);
    await app.page.click('#sheet [type=submit]');
  };
  return { ...app, calls, answer, connect };
}

test('connecting checks the link and address, then keeps the statement up to date', async () => {
  const { page, context, errors, calls, connect } = await openWithScript();
  await connect('https://example.com/exec', 'me@example.com');
  assert.match(await page.innerText('#m-hint'), /not a web app link/);
  await page.fill('#m-url', URL_OK); await page.fill('#m-email', 'nonsense');
  await page.click('#sheet [type=submit]');
  assert.match(await page.innerText('#m-hint'), /email address/);
  assert.equal(calls.length, 0);

  await page.fill('#m-email', 'me@example.com');
  await page.click('#sheet [type=submit]');
  await page.waitForSelector('#statement-card [data-mailsample]');
  const month = await page.evaluate(() => today().slice(0, 7));
  assert.deepEqual([calls[0].action, calls[0].email, calls[0].statements.map(s => s.month)], ['save', 'me@example.com', [month]]);

  await page.click('.tabs button[data-tab="home"]');
  await openNewEntry(page);
  await page.fill('#f-amount', '4321');
  await pickAction(page, 'pos');
  await page.click('#sheet [type=submit]');
  await page.waitForFunction(() => statementMail && !statementMail.pending && !mailBusy);
  assert.match(calls.at(-1).statements[0].html, /4,321/);

  await openSettings(page, 'statement');
  await page.click('[data-mailsample]');
  await page.waitForFunction(() => /Sample sent/.test(document.querySelector('#toast').textContent));
  assert.equal(calls.at(-1).action, 'test');

  // The link works like a password, so it is not part of the data that backups contain.
  assert.equal(await page.evaluate(() => JSON.stringify(db).includes('script.google')), false);

  await page.click('[data-mailsetup]');
  await page.click('[data-mailoff]');
  await page.waitForSelector('#statement-card [data-mailsetup].btn:not(.secondary)');
  assert.equal(calls.at(-1).action, 'stop');
  await context.close();
  assert.deepEqual(errors, []);
});

test('an unreachable script is reported, and changes are sent once it answers', async () => {
  const { page, context, calls, answer, connect } = await openWithScript();
  answer.fail = true;
  await connect(URL_OK, 'me@example.com');
  await page.waitForFunction(() => /Could not reach/.test(document.querySelector('#m-hint').textContent));
  assert.equal(await page.evaluate(() => statementMail), null);

  answer.fail = false;
  await page.click('#sheet [type=submit]');
  await page.waitForSelector('#statement-card [data-mailsample]');
  answer.fail = true;
  await page.evaluate(() => { persist(); return syncStatements(); });
  assert.match(await page.innerText('#statement-card'), /Could not reach/);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem(MAIL_KEY)).pending), true, 'remembered after closing the app');
  answer.fail = false;
  const before = calls.length;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => !statementMail.pending);
  assert.equal(calls.length, before + 1);
  await context.close();
});

test('last month is included after the month changes, but never months before connecting', async () => {
  const { page, context, calls } = await openWithScript();
  const months = since => page.evaluate(async ([url, since]) => { await pushStatements({ url, email: 'a@b.co', since }); return [addMonths(today().slice(0, 7), -1), today().slice(0, 7)]; }, [URL_OK, since]);
  const [prev, now] = await months('2020-01');
  assert.deepEqual(calls.at(-1).statements.map(s => s.month), [prev, now]);
  await months(now);
  assert.deepEqual(calls.at(-1).statements.map(s => s.month), [now]);
  await context.close();
});

/** Runs the Google script with stand-ins that keep Google's documented limits. */
function google(now) {
  const store = new Map(), mails = [], state = { now, triggers: [], mailFails: false };
  const blob = (data, type, name) => ({ data: Buffer.from(data), type, name, getBytes() { return this.data; }, getDataAsString() { return this.data.toString('utf8'); } });
  const props = { getProperty: k => store.get(k) ?? null, getKeys: () => [...store.keys()], deleteProperty: k => store.delete(k), deleteAllProperties: () => store.clear(),
    setProperty(k, v) { assert.ok(Buffer.byteLength(v) <= 9216, 'over 9 KB'); store.set(k, String(v)); }, setProperties(o) { for (const k in o) this.setProperty(k, o[k]); } };
  const builder = fn => { const t = { fn, getHandlerFunction: () => fn }; const b = { timeBased: () => b, everyDays: () => b, atHour: h => (t.hour = h, b), inTimezone: z => (t.zone = z, b), create: () => state.triggers.push(t) }; return b; };
  const ctx = vm.createContext({
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => props },
    ScriptApp: { getProjectTriggers: () => [...state.triggers], deleteTrigger: t => { state.triggers = state.triggers.filter(x => x !== t); }, newTrigger: builder },
    MailApp: { sendEmail: m => { if (state.mailFails) throw new Error('quota'); mails.push(m); } },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({ text, setMimeType() { return this; } }) },
    Utilities: { newBlob: blob, gzip: b => blob(zlib.gzipSync(b.data)), ungzip: b => blob(zlib.gunzipSync(b.data)),
      base64Encode: b => Buffer.from(b).toString('base64'), base64Decode: s => Buffer.from(s, 'base64'),
      formatDate: (d, zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit' }).format(d).slice(0, 7) },
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [state.now])); } },
  });
  vm.runInContext(SOURCE, ctx);
  return { store, mails, state, post: o => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(o) } }).text), daily: at => { state.now = at; ctx.sendDueStatements(); } };
}
const save = (g, months, html = 'x') => g.post({ action: 'save', email: 'me@example.com', zone: 'Asia/Karachi', statements: months.map(month => ({ month, title: 'Account statement ' + month, html, pdf: '%PDF ' + month })) });

test('script: sends a finished month once, in the user\'s time zone, then deletes its copy', () => {
  const g = google('2026-12-23T10:00:00Z');
  // Random text does not compress, so this needs many parts.
  const html = 'Rs ₨ ' + require('node:crypto').randomBytes(60000).toString('hex');
  assert.equal(save(g, ['2026-12'], html).ok, true);
  save(g, ['2026-12'], html);
  assert.equal(g.state.triggers.length, 1, 'one schedule, however often the app saves');
  assert.deepEqual([g.state.triggers[0].hour, g.state.triggers[0].zone], [8, 'Asia/Karachi']);

  g.daily('2026-12-31T18:00:00Z');
  assert.equal(g.mails.length, 0, 'still 31 December in Karachi');
  g.daily('2026-12-31T20:00:00Z');
  assert.equal(g.mails.length, 1, 'already 1 January in Karachi');
  assert.deepEqual([g.mails[0].to, g.mails[0].subject, g.mails[0].htmlBody === html], ['me@example.com', 'Account statement 2026-12', true]);
  const [pdf] = g.mails[0].attachments;
  assert.deepEqual([pdf.name, pdf.type, pdf.getDataAsString()], ['Account statement 2026-12.pdf', 'application/pdf', '%PDF 2026-12']);
  assert.ok(![...g.store.keys()].some(k => /2026-12/.test(k)), 'figures are deleted after sending');

  save(g, ['2026-12', '2027-01']);
  g.daily('2027-01-02T04:00:00Z');
  assert.equal(g.mails.length, 1, 'a late change to December does not send it twice');
  g.daily('2027-02-01T04:00:00Z');
  assert.equal(g.mails.length, 2);
});

test('script: a PDF too big for Google to keep is left out, and the email still goes', () => {
  const g = google('2026-12-23T10:00:00Z');
  g.post({ action: 'save', email: 'me@example.com', zone: 'Asia/Karachi', statements: [{ month: '2026-12', title: 'T', html: 'x', pdf: require('node:crypto').randomBytes(300000).toString('hex') }] });
  g.daily('2027-01-01T04:00:00Z');
  assert.deepEqual([g.mails[0].htmlBody, g.mails[0].attachments.length], ['x', 0]);
});

test('script: tries again the next day if sending fails, refuses bad addresses, and stops on request', () => {
  const g = google('2026-12-23T10:00:00Z');
  assert.equal(g.post({ action: 'save', email: 'a@b.co,c@d.co', statements: [] }).ok, false);
  save(g, ['2026-12']);
  g.state.mailFails = true;
  assert.throws(() => g.daily('2027-01-01T04:00:00Z'));
  g.state.mailFails = false;
  g.daily('2027-01-02T04:00:00Z');
  assert.equal(g.mails.length, 1);
  save(g, ['2027-01']);
  g.post({ action: 'stop' });
  assert.deepEqual([g.store.size, g.state.triggers.length], [0, 0]);
});

test('first setup shows one step at a time, and going back keeps what was typed', async () => {
  const { page, context, errors } = await openWithScript();
  await page.click('[data-mailsetup]');
  assert.match(await page.innerText('#sheet'), /Step 1 of 5[\s\S]*Copy the script/);
  assert.equal(await page.isVisible('#m-url'), false);
  assert.equal(await page.isVisible('[data-stepback]'), false, 'nothing before the first step');
  for (let i = 0; i < 4; i++) await page.click('[data-stepnext]');
  assert.equal(await page.isVisible('[data-stepnext]'), false);
  await page.fill('#m-url', URL_OK);
  await page.click('[data-stepback]');
  assert.match(await page.innerText('#sheet'), /Step 4 of 5[\s\S]*allow access/);
  await page.click('[data-stepnext]');
  assert.equal(await page.inputValue('#m-url'), URL_OK);
  await context.close();
  assert.deepEqual(errors, []);
});
