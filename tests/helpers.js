'use strict';
const assert = require('node:assert/strict');
// Shared setup: serves the app folder over HTTP and opens it in headless Chromium.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const STORE_KEY = 'expense-manager-v1';

function startServer() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

let shared;
/** One browser and server for the whole test file. */
async function setup() {
  if (shared) return shared;
  const server = await startServer();
  const browser = await chromium.launch();
  shared = { server, browser, url: `http://127.0.0.1:${server.address().port}/index.html` };
  return shared;
}
async function teardown() {
  if (!shared) return;
  await shared.browser.close();
  shared.server.close();
  shared = null;
}

/**
 * Opens the app in a fresh, empty browser profile.
 * `data` (optional) is put in localStorage first, as if saved earlier.
 * `beforeLoad(page)` (optional) runs before the app loads, e.g. to add more init scripts.
 * Returns { page, errors, dialogs } where errors collects uncaught page errors.
 */
async function openApp(data, { autoAccept = true, beforeLoad } = {}) {
  const { browser, url } = await setup();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [], dialogs = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { dialogs.push(d.message()); autoAccept ? d.accept() : d.dismiss(); });
  const seed = data === undefined ? null : JSON.stringify(data);
  await page.addInitScript(([key, seed]) => {
    sessionStorage.setItem('splashSeen', '1');
    if (seed !== null && !sessionStorage.getItem('seeded')) { localStorage.setItem(key, seed); sessionStorage.setItem('seeded', '1'); }
  }, [STORE_KEY, seed]);
  if (beforeLoad) await beforeLoad(page);
  await page.goto(url);
  await page.waitForFunction(() => document.querySelector('#view').children.length > 0);
  return { page, context, errors, dialogs };
}

/** Opens the new-entry form and waits until the app has put the cursor in the amount box. */
async function openNewEntry(page) {
  await page.click('#fab');
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'f-amount');
}

/** In the open entry form, picks what happened (an ACTIONS id) and, for spending, a category. */
async function pickAction(page, action, category = 'groceries') {
  const mode = await page.evaluate(a => modeOf(a), action);
  await page.click(`#sheet [data-set="mode"][data-v="${mode}"]`);
  if (mode === 'spent') {
    if (await page.locator('#sheet [data-open="method"]').count()) {
      await page.click('#sheet [data-open="method"]');
      await page.click(`#sheet [data-set="action"][data-v="${action}"]`);
    }
    await page.click(`#sheet [data-set="categoryId"][data-v="${category}"]`);
  } else await page.click(`#sheet [data-set="action"][data-v="${action}"]`);
}

/** A small, ready-to-use v2 data set: one bank, cash, setup done. */
function baseData(extra = {}) {
  return {
    version: 2,
    accounts: [
      { id: 'hbl', name: 'HBL', kind: 'bank', emoji: '🏦', opening: 100000 },
      { id: 'cash', name: 'Cash in hand', kind: 'cash', emoji: '💵', opening: 5000 },
    ],
    entries: [], people: [], committees: [], investments: [], valuations: [],
    settings: { openingDate: '2026-01-01', setupDone: true, welcomeSeen: true, lastAccount: 'hbl' },
    ...extra,
  };
}

let n = 0;
/** Shorthand for an entry. */
const entry = (type, amount, date, more = {}) => ({ id: 'e' + (++n), type, amount, date, note: '', createdAt: `2026-01-01T00:00:${String(n % 60).padStart(2, '0')}Z`, ...more });

/** Opens a page of the Settings screen: accounts, categories, backup, statement or app. */
async function openSettings(page, name) {
  await page.click('.tabs button[data-tab="settings"]');
  await page.click(`#view [data-page="${name}"]`);
}

/** Writes a JSON (or raw text) backup to a temp file and restores it through the Settings screen. */
async function importFile(page, content, { confirm = true } = {}) {
  const os = require('node:os');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'em-')), 'backup.json');
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  await openSettings(page, 'backup');
  await page.setInputFiles('#import-file', file);
  await page.waitForTimeout(150);
  if (confirm && await page.isVisible('#sheet [data-dorestore]')) await page.click('#sheet [data-dorestore]');
}

/** The rules every screen follows: no text under 12 pixels, everything tapped at least 44 high, no sideways scrolling. */
async function checkScreen(page, root, where = root) {
  const bad = await page.evaluate(sel => {
    // Phones differ in how tall their font is, so heights must not depend on it.
    const tight = new CSSStyleSheet(); tight.replaceSync('* { line-height: 1 !important; }'); document.adoptedStyleSheets = [tight];
    const out = [], el = document.querySelector(sel), seen = x => x.getClientRects().length > 0;
    for (const x of el.querySelectorAll('*')) {
      if (!seen(x)) continue;
      const h = Math.round(x.getBoundingClientRect().height), text = x.textContent.trim().slice(0, 30);
      if ([...x.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(x).fontSize) < 12) out.push('small text: ' + text);
      if (x.matches('button:not(.swatch):not(.icon-opt), li[role=button]') && h < 44) out.push(`low (${h}): ${text}`);
    }
    if (el.scrollWidth > el.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth) out.push('scrolls sideways');
    document.adoptedStyleSheets = [];
    return [...new Set(out)];
  }, root);
  assert.deepEqual(bad, [], where);
}

module.exports = { checkScreen, setup, teardown, openApp, openNewEntry, pickAction, baseData, entry, openSettings, importFile, STORE_KEY };
