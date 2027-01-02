'use strict';

/* ============================================================
   Expense Manager: a personal, offline-first money tracker (PKR).
   All data lives on the device (localStorage). The storage layer
   is isolated in `Store` so a Google Drive sync can be added later.

   Data model (version 2)
   - accounts:    bank accounts, cash and credit cards (cards.js), each with an opening balance
   - entries:     every money movement. `type` decides how it is counted:
       income            money earned (salary, transfer received, other)     +account
       expense           spending with a category and method (POS, online…)  -account
       transfer          own money moving between accounts (ATM, bank→bank)  -from +to
       lend / repay      money lent to a person and returned                 -/+account
       writeoff          part of a loan that will not come back              (no account)
       borrow / payback  money borrowed from a person and returned (borrow.js)   +/-account
       forgiven          borrowed money that need not be paid back   (no account)
       committee_pay / committee_receive   committee installments and payout -/+account
       invest / divest   money into / out of an investment                   -/+account
   - people, committees, investments, valuations, categories
   - trash:       single items deleted in the last 30 days, see "Recently deleted"
   - laterEntries, and unknown parts: see "must not take saved data with it" below
   - budgets:     savings target and monthly limits per category (see budgets.js)
   - zakat:       zakat date and choices (see zakat.js)
   - advice:      suggestions the person has hidden (see advisor.js)
   - recurring:   bills, salary and so on that repeat (see recurring.js)
   An entry with `before: true` was already in the starting balances, see before.js.
   Fields `origin` and `ref` on entries, and `number` on accounts, are kept
   for phase 2 (reading bank SMS in the Android version).
   ============================================================ */

const STORE_KEY = 'expense-manager-v1';

// Running inside the Android app (Capacitor) rather than a browser.
const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const nativePlugin = name => (NATIVE && window.Capacitor.Plugins && window.Capacitor.Plugins[name]) || null;
// In-app updates for the Android app (see "App updates" below).
const updater = nativePlugin('AppUpdater');
// state: idle | checking | latest | available | downloading | permission | installing | error
const upd = { state: 'idle', info: null, percent: -1, message: '', checkedAt: 0 };
const UPDATE_STATES = ['available', 'downloading', 'permission', 'installing'];
const DATA_VERSION = 2;

const DEFAULT_CATEGORIES = [
  { id: 'home',       name: 'Home (general)',   emoji: '🏠', color: '#4f7cff' },
  { id: 'groceries',  name: 'Groceries',        emoji: '🛒', color: '#22a06b' },
  { id: 'renovation', name: 'Home renovation',  emoji: '🔨', color: '#e2683c' },
  { id: 'utilities',  name: 'Utility bills',    emoji: '💡', color: '#d4a017' },
  { id: 'transport',  name: 'Transport & fuel', emoji: '🚗', color: '#8e5cd9' },
  { id: 'health',     name: 'Health',           emoji: '💊', color: '#e5484d' },
  { id: 'education',  name: 'Education & fees', emoji: '📚', color: '#0e9aa7' },
  { id: 'dining',     name: 'Dining & outings', emoji: '🍽️', color: '#c2185b' },
  { id: 'family',     name: 'Family & gifts',   emoji: '🎁', color: '#6d8a1f' },
  { id: 'other',      name: 'Other',            emoji: '📦', color: '#7a7f8a' },
];
// Icons offered when adding or editing a category, grouped so each one hints at what the category is for.
// `k` holds words that, typed in the name, pick that icon automatically.
const CATEGORY_ICONS = [
  { group: 'Home', icons: [
    { e: '🏠', n: 'Home', k: 'home house ghar' }, { e: '🔨', n: 'Repairs', k: 'renovation repair construction' }, { e: '🛋️', n: 'Furniture', k: 'furniture sofa decor' },
    { e: '🧹', n: 'Cleaning', k: 'cleaning maid helper' }, { e: '🔑', n: 'Rent', k: 'rent lease' }, { e: '🪴', n: 'Garden', k: 'garden plants' },
    { e: '🔌', n: 'Appliances', k: 'appliance electronics' }, { e: '🧺', n: 'Laundry', k: 'laundry washing' } ] },
  { group: 'Bills', icons: [
    { e: '💡', n: 'Electricity', k: 'electricity bill utilities light' }, { e: '🔥', n: 'Gas', k: 'gas sui' }, { e: '🚰', n: 'Water', k: 'water' },
    { e: '📱', n: 'Mobile', k: 'mobile phone balance' }, { e: '🌐', n: 'Internet', k: 'internet wifi broadband' }, { e: '📺', n: 'TV / streaming', k: 'tv cable netflix streaming subscription' },
    { e: '🧾', n: 'Taxes & fees', k: 'tax fee fees challan' }, { e: '🛡️', n: 'Insurance', k: 'insurance takaful' } ] },
  { group: 'Food', icons: [
    { e: '🍲', n: 'Food', k: 'food khana meal meals eating' }, { e: '🛒', n: 'Groceries', k: 'grocery groceries ration' }, { e: '🍽️', n: 'Dining out', k: 'dining restaurant outing' }, { e: '🍔', n: 'Fast food', k: 'fastfood burger pizza shawarma' },
    { e: '☕', n: 'Tea & coffee', k: 'tea coffee chai cafe' }, { e: '🥩', n: 'Meat', k: 'meat butcher' }, { e: '🥦', n: 'Vegetables', k: 'vegetable vegetables fruit sabzi' },
    { e: '🥛', n: 'Milk', k: 'milk dairy' }, { e: '🍞', n: 'Bakery', k: 'bakery bread' } ] },
  { group: 'Travel', icons: [
    { e: '🚗', n: 'Car', k: 'car transport' }, { e: '⛽', n: 'Fuel', k: 'fuel petrol diesel' }, { e: '🏍️', n: 'Bike', k: 'bike motorcycle' },
    { e: '🚕', n: 'Taxi / ride', k: 'taxi uber careem ride rickshaw' }, { e: '🚌', n: 'Bus / train', k: 'bus train metro' }, { e: '✈️', n: 'Flights', k: 'flight flights air travel' },
    { e: '🏨', n: 'Hotel', k: 'hotel stay' }, { e: '🔧', n: 'Car service', k: 'service mechanic maintenance' } ] },
  { group: 'Family & health', icons: [
    { e: '👶', n: 'Kids', k: 'kids baby children child' }, { e: '📚', n: 'Education', k: 'education school books tuition' }, { e: '🎓', n: 'University', k: 'university college' },
    { e: '💊', n: 'Medicine', k: 'medicine pharmacy health' }, { e: '🏥', n: 'Hospital', k: 'hospital doctor clinic medical' }, { e: '🦷', n: 'Dental', k: 'dental dentist' },
    { e: '👴', n: 'Parents', k: 'parents mother father elders' }, { e: '🐾', n: 'Pets', k: 'pet pets cat dog' } ] },
  { group: 'Personal', icons: [
    { e: '👕', n: 'Clothes', k: 'clothes clothing dress shopping' }, { e: '👟', n: 'Shoes', k: 'shoes' }, { e: '💇', n: 'Salon', k: 'salon haircut barber beauty' },
    { e: '🧴', n: 'Toiletries', k: 'toiletries cosmetics personal care' }, { e: '🏋️', n: 'Fitness', k: 'gym fitness sport sports' }, { e: '🎮', n: 'Games & fun', k: 'game games fun hobby entertainment' },
    { e: '🎬', n: 'Movies', k: 'movie movies cinema' }, { e: '📦', n: 'Other', k: 'other misc' } ] },
  { group: 'Giving & money', icons: [
    { e: '🎁', n: 'Gifts', k: 'gift gifts family' }, { e: '🤲', n: 'Charity', k: 'charity zakat sadqa donation' }, { e: '🕌', n: 'Religious', k: 'religious mosque eid qurbani' },
    { e: '💍', n: 'Weddings', k: 'wedding weddings shaadi' }, { e: '🎉', n: 'Events', k: 'event events party birthday' }, { e: '💳', n: 'Card & bank fees', k: 'card bank charges' },
    { e: '🏦', n: 'Loan payments', k: 'loan installment emi' }, { e: '🏷️', n: 'General', k: '' } ] },
];
// Picks an icon whose keywords match a word in the category name, or null.
function suggestIcon(name) {
  const words = name.toLowerCase().split(/[^a-z]+/).filter(w => w.length > 2);
  for (const g of CATEGORY_ICONS) for (const i of g.icons) {
    const keys = i.k.split(' ');
    if (words.some(w => keys.some(k => k && (w === k || (w.length > 3 && k.startsWith(w)) || (k.length > 3 && w.startsWith(k)))))) return i.e;
  }
  return null;
}
const PALETTE = ['#4f7cff', '#22a06b', '#e2683c', '#d4a017', '#8e5cd9', '#e5484d', '#0e9aa7', '#c2185b', '#6d8a1f', '#7a7f8a'];
const INVESTMENT_KINDS = ['Mutual fund', 'Stocks', 'Gold', 'Property', 'National Savings', 'Bank deposit', 'Business', 'Crypto', 'Other'];

/* What the person can pick on the entry screen, per account kind and direction.
   `needs` decides which extra field is shown. */
const ACTIONS = [
  // Money in
  { id: 'salary',   dir: 'in',  label: 'Salary',              emoji: '💼', type: 'income', source: 'salary' },
  { id: 'received', dir: 'in',  label: 'Transfer received',   emoji: '📥', type: 'income', source: 'transfer', kinds: ['bank'] },
  { id: 'repay',    dir: 'in',  label: 'Lent money returned', emoji: '↩️', type: 'repay', needs: 'person' },
  { id: 'borrow',   dir: 'in',  label: 'Borrowed',            emoji: '🙋', type: 'borrow', needs: 'person' },
  { id: 'cpayout',  dir: 'in',  label: 'Committee payout',    emoji: '🎉', type: 'committee_receive', needs: 'committee' },
  { id: 'divest',   dir: 'in',  label: 'Investment cash-out', emoji: '💵', type: 'divest', needs: 'investment' },
  { id: 'found',    dir: 'in',  label: 'Found / other',       emoji: '🪙', type: 'income', source: 'other', kinds: ['cash'] },
  { id: 'otherin',  dir: 'in',  label: 'Other income',        emoji: '💰', type: 'income', source: 'other', kinds: ['bank'] },
  // Money out
  { id: 'atm',      dir: 'out', label: 'ATM withdrawal',      emoji: '🏧', type: 'transfer', method: 'atm', needs: 'cashAccount', kinds: ['bank'] },
  { id: 'pos',      dir: 'out', label: 'POS / card purchase', emoji: '💳', type: 'expense', method: 'pos', needs: 'category', kinds: ['bank'] },
  { id: 'online',   dir: 'out', label: 'Online purchase',     emoji: '🛍️', type: 'expense', method: 'online', needs: 'category', kinds: ['bank'] },
  { id: 'sendpay',  dir: 'out', label: 'Transfer: payment or fee', emoji: '📤', type: 'expense', method: 'transfer', needs: 'category', kinds: ['bank'] },
  { id: 'spend',    dir: 'out', label: 'Cash expense',        emoji: '🧾', type: 'expense', method: 'cash', needs: 'category', kinds: ['cash'] },
  { id: 'lend',     dir: 'out', label: 'Lend to someone',     emoji: '🤝', type: 'lend', needs: 'person' },
  { id: 'payback',  dir: 'out', label: 'Pay back a loan',     emoji: '🤲', type: 'payback', needs: 'person' },
  { id: 'cpay',     dir: 'out', label: 'Committee installment', emoji: '🗓️', type: 'committee_pay', needs: 'committee' },
  { id: 'invest',   dir: 'out', label: 'Invest',              emoji: '📈', type: 'invest', needs: 'investment' },
  { id: 'move',     dir: 'out', label: 'To my other account', emoji: '🔁', type: 'transfer', method: 'own', needs: 'toAccount' },
];
const actionById = id => ACTIONS.find(a => a.id === id);
const METHOD_LABEL = { pos: 'POS / card', online: 'Online', transfer: 'Bank transfer', cash: 'Cash', other: 'Other' };
const SOURCE_LABEL = { salary: 'Salary', transfer: 'Transfer received', other: 'Other income' };

/* ---------------- Helpers ---------------- */

const numFmt = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 0 });
const money = n => (n < 0 ? '−' : '') + 'Rs ' + numFmt.format(Math.abs(Math.round(n)));
/** Short amount for tight spaces, e.g. 950, 1.2K, 84K, 1.5M. */
const shortMoney = n => {
  const v = Math.round(n);
  for (const [size, unit] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) {
    // 999,500 rounds up to the next unit instead of showing 1000K
    if (v >= size * (size === 1e3 ? 1 : 0.9995)) return (v / size < 9.95 ? Math.round(v / size * 10) / 10 : Math.round(v / size)) + unit;
  }
  return String(v);
};
const pct = n => (n > 0 ? '+' : '') + (Math.round(n * 10) / 10) + '%';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = sel => document.querySelector(sel);
const sum = (list, f = e => e.amount) => list.reduce((s, x) => s + (f(x) || 0), 0);

const pad = n => String(n).padStart(2, '0');
const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d || 1); };
const today = () => isoDate(new Date());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const prettyDate = s => { const d = parseDate(s); return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const shortDate = s => { const d = parseDate(s); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const monthLabel = ym => { const [y, m] = ym.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; };
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

/** Largest amount the app accepts (Rs 1 trillion). Keeps sums well inside exact number precision. */
const MAX_AMOUNT = 1e12;
const round2 = n => Math.round(n * 100) / 100;

/** A positive amount typed by the person ("1,500", "99.5"), or null. Only plain decimal digits are accepted. */
function parseAmount(v) {
  const t = String(v ?? '').replace(/[,\s]/g, '');
  if (!/^\d*\.?\d+$/.test(t)) return null;
  const n = round2(Number(t));
  return n > 0 && n <= MAX_AMOUNT ? n : null;
}
/** A balance that may be negative or empty (empty = 0), or null when it can't be read. */
function parseSigned(v) {
  const t = String(v ?? '').replace(/[,\s]/g, '');
  if (t === '') return 0;
  if (!/^-?\d*\.?\d+$/.test(t)) return null;
  const n = round2(Number(t));
  return Math.abs(n) <= MAX_AMOUNT ? n : null;
}

/** Puts commas in an amount being typed, or returns it as it is when it is not a plain number yet. */
function withCommas(v) {
  const t = v.replace(/,/g, '');
  if (!/^-?\d+(\.\d*)?$/.test(t)) return v;
  const [whole, dec] = t.split('.');
  return whole.replace(/\B(?=(\d{3})+$)/g, ',') + (dec === undefined ? '' : '.' + dec);
}
/** Same, for an input box: the cursor stays after the digit just typed. */
function commaInput(el) {
  const after = el.value.slice(el.selectionStart).replace(/,/g, '').length, v = withCommas(el.value);
  if (v === el.value) return;
  el.value = v;
  let i = v.length;
  for (let left = after; left > 0; i--) if (v[i - 1] !== ',') left--;
  if (v[i - 1] === ',') i--;
  el.setSelectionRange(i, i);
}

/** A real calendar date "YYYY-MM-DD" between 1900 and 2199. */
function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const x = new Date(y, m - 1, d);
  return y >= 1900 && y < 2200 && x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d;
}
const isValidMonth = s => typeof s === 'string' && /^\d{4}-\d{2}$/.test(s) && isValidDate(s + '-01');

/** {start, end (exclusive), label} for a week (Mon-Sun), month or year containing `anchor`. */
function periodRange(kind, anchor) {
  const a = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  if (kind === 'week') {
    const start = addDays(a, -((a.getDay() + 6) % 7));
    const end = addDays(start, 7);
    const last = addDays(end, -1);
    return { start, end, label: `${start.getDate()} ${MONTHS[start.getMonth()]} – ${last.getDate()} ${MONTHS[last.getMonth()]}` };
  }
  if (kind === 'month') {
    const start = new Date(a.getFullYear(), a.getMonth(), 1);
    return { start, end: new Date(a.getFullYear(), a.getMonth() + 1, 1), label: `${MONTHS[a.getMonth()]} ${a.getFullYear()}` };
  }
  const start = new Date(a.getFullYear(), 0, 1);
  return { start, end: new Date(a.getFullYear() + 1, 0, 1), label: String(a.getFullYear()) };
}
function shiftAnchor(kind, anchor, step) {
  const d = new Date(anchor);
  if (kind === 'week') d.setDate(d.getDate() + 7 * step);
  else if (kind === 'month') { d.setDate(1); d.setMonth(d.getMonth() + step); }
  else d.setFullYear(d.getFullYear() + step);
  return d;
}
/** Whether there is a period to go forward to: up to now, or later when something is already recorded there. */
const hasLater = r => { const next = isoDate(r.end); return next <= today() || db.entries.some(e => e.date >= next); };
/** Whether an entry belongs to period `r`. One from before the app (before.js) belongs to none. */
const inRange = (e, r) => e.before !== true && e.date >= isoDate(r.start) && e.date < isoDate(r.end);

/* ---------------- Storage & migration ---------------- */

const Store = {
  empty() {
    return {
      version: DATA_VERSION,
      accounts: [{ id: 'cash', name: 'CASH', kind: 'cash', emoji: '💵', opening: 0 }],
      categories: DEFAULT_CATEGORIES.map(c => ({ ...c })),
      entries: [],
      people: [],
      committees: [],
      investments: [],
      valuations: [],
      trash: [],
      recurring: [],
      budgets: { target: 0, limits: [] },
      advice: { hidden: [] },
      settings: { openingDate: today(), setupDone: false, lastAccount: null },
      updatedAt: new Date().toISOString(),
    };
  },
  load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      return raw ? this.normalize(JSON.parse(raw)) : this.empty();
    } catch (e) {
      console.error('Could not read saved data', e);
      // Keep the unreadable copy so it is not lost when the app saves again.
      try { const raw = localStorage.getItem(STORE_KEY); if (raw) localStorage.setItem(STORE_KEY + '-unreadable', raw); } catch (_) { /* ignore */ }
      return this.empty();
    }
  },
  save(data) {
    data.updatedAt = new Date().toISOString();
    try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); this.failed = false; return true; }
    catch (e) { console.error('Could not save', e); this.failed = true; return false; }
  },
  normalize(d) {
    if (!d || typeof d !== 'object') throw new Error('Not a valid backup file');
    if (Array.isArray(d)) throw new Error('Not a valid backup file');
    if ((Number(d.version) || 1) < 2) d = migrateV1(d);
    return sanitize(d, this.empty());
  },
};

/* ---------------- App themes ----------------
   A theme is a pair of gradient colours plus a pattern (drawn in styles.css, see .pat).
   Every colour here is dark enough for the white text of the banner and buttons;
   the lighter and darker shades the rest of the app needs are worked out from the pair. */

const THEMES = [
  { id: 'classic', name: 'Classic', from: '#1f6f5c', to: '#34a383' }, // the colours in styles.css
  { id: 'ocean', name: 'Ocean', from: '#1d4ed8', to: '#0e7490' },
  { id: 'sunset', name: 'Sunset', from: '#be185d', to: '#c2410c' },
  { id: 'violet', name: 'Violet', from: '#5b21b6', to: '#a21caf' },
  { id: 'forest', name: 'Forest', from: '#14532d', to: '#4d7c0f' },
  { id: 'berry', name: 'Berry', from: '#881337', to: '#7e22ce' },
  { id: 'copper', name: 'Copper', from: '#7c2d12', to: '#b45309' },
  { id: 'midnight', name: 'Midnight', from: '#1e1b4b', to: '#4338ca' },
];
const PATTERNS = [['none', 'Plain'], ['dots', 'Dots'], ['waves', 'Waves'], ['stripes', 'Stripes'], ['diamonds', 'Diamonds'], ['stars', 'Stars'], ['leaves', 'Leaves'], ['bubbles', 'Bubbles']];
const THEME_COLORS = [['#be123c', 'Red'], ['#be185d', 'Pink'], ['#a21caf', 'Magenta'], ['#6d28d9', 'Purple'], ['#4338ca', 'Indigo'], ['#1d4ed8', 'Blue'], ['#0369a1', 'Sky blue'],
  ['#0f766e', 'Teal'], ['#15803d', 'Green'], ['#4d7c0f', 'Olive'], ['#b45309', 'Amber'], ['#c2410c', 'Orange'], ['#78350f', 'Brown'], ['#334155', 'Grey']];

const OWN_COLORS = { from: '#6d28d9', to: '#0369a1' }; // where "My own" starts

/** A saved theme with only known values, or null for the standard look. */
function cleanTheme(t) {
  if (!isObj(t)) return null;
  const known = c => THEME_COLORS.some(([hex]) => hex === c);
  const r = { id: 'classic', pattern: PATTERNS.some(([id]) => id === t.pattern) ? t.pattern : 'none' };
  if (known(t.from) && known(t.to)) Object.assign(r, { from: t.from, to: t.to }); // kept while another theme is in use
  if (THEMES.some(x => x.id === t.id) || (t.id === 'custom' && r.from)) r.id = t.id;
  return r;
}
const currentTheme = () => db.settings.theme || { id: 'classic', pattern: 'none' };
const themeColors = t => (t.id === 'custom' ? { name: 'My own', from: t.from, to: t.to } : THEMES.find(x => x.id === t.id));
const themeName = t => themeColors(t).name + (t.pattern === 'none' ? '' : ' · ' + PATTERNS.find(([id]) => id === t.pattern)[1]);

const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
/** `part` (0 to 1) of colour a mixed into colour b. */
const mix = (a, b, part) => { const y = rgbOf(b); return '#' + rgbOf(a).map((v, i) => Math.round(v * part + y[i] * (1 - part)).toString(16).padStart(2, '0')).join(''); };
const luminance = hex => { const [r, g, b] = rgbOf(hex).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
/** Moves a colour towards black or white until it can be read on every one of the backgrounds. */
function readable(color, towards, backgrounds) {
  let c = color;
  for (let part = 0.95; part > 0 && backgrounds.some(b => contrast(c, b) < 4.6); part -= 0.05) c = mix(color, towards, part);
  return c;
}

function themeShades({ from, to }) {
  const light = { bg: mix(from, '#f7f7f8', 0.05), card: '#ffffff', line: mix(from, '#e6e7ea', 0.08), soft: mix(from, '#ffffff', 0.11), 'page-a': mix(from, '#ffffff', 0.17), 'page-b': mix(to, '#ffffff', 0.17) };
  const dark = { bg: mix(from, '#111214', 0.08), card: mix(from, '#1c1d20', 0.09), line: mix(from, '#33353a', 0.12), soft: mix(from, '#1c1d20', 0.4), 'page-a': mix(from, '#111214', 0.34), 'page-b': mix(to, '#111214', 0.28) };
  light.brand = readable(from, '#000000', [light.card, light.bg, light.soft]);
  dark.brand = readable(from, '#ffffff', [dark.card, dark.bg, dark.soft]);
  return { light, dark };
}

function applyTheme() {
  const t = currentTheme(), root = document.documentElement, colors = themeColors(t);
  root.removeAttribute('style');
  root.toggleAttribute('data-themed', t.id !== 'classic');
  if (t.id !== 'classic') {
    root.style.setProperty('--from', colors.from);
    root.style.setProperty('--to', colors.to);
    for (const [mode, shades] of Object.entries(themeShades(colors))) for (const [k, v] of Object.entries(shades)) root.style.setProperty(`--${mode}-${k}`, v);
  }
  document.body.dataset.pat = $('.topbar').dataset.pat = t.pattern;
  $('meta[name="theme-color"]').content = colors.from;
}

/* ---------------- Cleaning saved or imported data ----------------
   A backup file can be edited by hand or come from somewhere else, so every
   field is checked and given the right type before the app uses it. Text stays
   text (and is escaped when shown), numbers must be real numbers in range,
   dates must be real dates, and unknown fields are dropped. */

const ENTRY_TYPES = ['income', 'expense', 'transfer', 'lend', 'repay', 'writeoff', 'committee_pay', 'committee_receive', 'invest', 'divest', ...BORROW_TYPES];
const METHODS = ['pos', 'online', 'transfer', 'cash', 'atm', 'own', 'other'];
const SOURCES = ['salary', 'transfer', 'other'];
// What can be in "Recently deleted", and the list each kind belongs to.
const TRASH_KINDS = { entry: 'entries', account: 'accounts', category: 'categories', person: 'people', committee: 'committees', investment: 'investments', value: 'valuations', recurring: 'recurring' };
const KEEP_DAYS = 30;
const daysLeft = t => Math.min(KEEP_DAYS, Math.ceil(KEEP_DAYS - (Date.now() - Date.parse(t.deletedAt)) / 864e5));
const stillKept = t => daysLeft(t) > 0;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const txt = (v, max) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '').slice(0, max);
const idOf = v => txt(v, 64) || uid();
const numIn = (v, lo, hi, def) => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN; return Number.isFinite(n) && n >= lo && n <= hi ? n : def; };
const intIn = (v, lo, hi, def) => { const n = numIn(v, lo, hi, NaN); return Number.isInteger(n) ? n : def; };
const list = v => (Array.isArray(v) ? v.filter(isObj) : []);
const stamp = v => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v.slice(0, 40) : '');

/* A feature that is taken out again must not take saved data with it. Entries of a type this version
   does not know wait in `laterEntries`, uncounted, and the parts below are kept as they are,
   so all of it is there again when a version that knows them is installed. */
const LATER_PARTS = ['budgets', 'zakat'];
const LATER_SETTINGS = ['compareRate'];
const LATER_MOST = 5000; // values in one part

/** A copy with only plain values, short texts and ordinary names. */
function plainCopy(v, room = { left: LATER_MOST }, depth = 0) {
  if (room.left-- <= 0 || depth > 4) return undefined;
  if (typeof v === 'string') return v.slice(0, 200);
  if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return v;
  if (Array.isArray(v)) return v.map(x => plainCopy(x, room, depth + 1)).filter(x => x !== undefined);
  if (!isObj(v)) return undefined;
  const out = {};
  for (const k of Object.keys(v)) {
    if (!/^[a-z]\w{0,40}$/i.test(k) || k === 'constructor' || k === 'prototype') continue;
    const x = plainCopy(v[k], room, depth + 1);
    if (x !== undefined) out[k] = x;
  }
  return out;
}
const isLaterEntry = e => typeof e.type === 'string' && /^[a-z_]{1,32}$/.test(e.type) && !ENTRY_TYPES.includes(e.type) && isValidDate(e.date) && numIn(e.amount, 0.01, MAX_AMOUNT, null) !== null;

function sanitize(d, out) {
  const accounts = list(d.accounts).map(a => {
    const kind = a.kind === 'cash' ? 'cash' : 'bank';
    let name = txt(a.name, 60).trim();
    if (kind === 'cash' && name === 'Cash in hand') name = 'CASH'; // old default name
    const acc = { id: idOf(a.id), name: name || (kind === 'cash' ? 'CASH' : 'Bank'), kind,
      emoji: txt(a.emoji, 8) || (kind === 'cash' ? '💵' : '🏦'), opening: round2(numIn(a.opening, -MAX_AMOUNT, MAX_AMOUNT, 0)) };
    const number = txt(a.number, 20).replace(/\D/g, '').slice(-4);
    if (number) acc.number = number;
    if (a.closed === true) acc.closed = true;
    const card = kind === 'bank' && cleanCard(a.card);
    if (card) acc.card = card;
    return acc;
  });
  if (accounts.length) out.accounts = accounts;

  const categories = list(d.categories).map(c => ({ id: idOf(c.id), name: txt(c.name, 60).trim() || 'Category',
    emoji: txt(c.emoji, 8) || '🏷️', color: HEX_COLOR.test(c.color) ? c.color : '#7a7f8a' }));
  if (categories.length) out.categories = categories;

  const entries = [...list(d.entries), ...list(d.laterEntries)];
  const later = entries.filter(isLaterEntry).slice(0, 20000).map(e => plainCopy(e));
  if (later.length) out.laterEntries = later;
  out.entries = entries.filter(e => ENTRY_TYPES.includes(e.type) && isValidDate(e.date)).map(e => {
    const amount = round2(numIn(e.amount, 0, MAX_AMOUNT, 0));
    const r = { id: idOf(e.id), type: e.type, action: txt(e.action, 32), amount, date: e.date, note: txt(e.note, 200),
      createdAt: stamp(e.createdAt), origin: txt(e.origin, 20) || 'manual' };
    for (const k of ['accountId', 'toAccountId', 'categoryId', 'personId', 'committeeId', 'investmentId']) if (e[k] != null) r[k] = txt(e[k], 64);
    if (METHODS.includes(e.method)) r.method = e.method;
    if (SOURCES.includes(e.source)) r.source = e.source;
    if (r.type === 'borrow' && isValidDate(e.payBy)) r.payBy = e.payBy;
    if (r.type === 'expense' && isValidDate(e.zakatFor)) r.zakatFor = e.zakatFor;
    if (BEFORE_TYPES.includes(r.type) && typeof e.before === 'boolean') { r.before = e.before; if (r.before) delete r.accountId; }
    if (e.ref != null) r.ref = txt(e.ref, 100);
    if (e.recurringId != null && isValidDate(e.recurringDue)) { r.recurringId = txt(e.recurringId, 64); r.recurringDue = e.recurringDue; }
    return r;
  }).filter(e => e.amount > 0);

  out.people = list(d.people).map(p => ({ id: idOf(p.id), name: txt(p.name, 60).trim() || 'Unknown person' }));

  out.committees = list(d.committees).map(c => {
    const months = intIn(c.months, 1, 600, 12);
    return { id: idOf(c.id), name: txt(c.name, 60).trim() || 'Committee', installment: round2(numIn(c.installment, 0, MAX_AMOUNT, 0)),
      months, payoutTurn: intIn(c.payoutTurn, 1, months, 1), startMonth: isValidMonth(c.startMonth) ? c.startMonth : '', createdAt: stamp(c.createdAt) };
  });

  out.investments = list(d.investments).map(i => ({ id: idOf(i.id), name: txt(i.name, 60).trim() || 'Investment',
    kind: INVESTMENT_KINDS.includes(i.kind) ? i.kind : 'Other', createdAt: stamp(i.createdAt) }));

  out.valuations = list(d.valuations).filter(v => isValidDate(v.date) && numIn(v.value, 0, MAX_AMOUNT, null) !== null)
    .map(v => ({ id: idOf(v.id), investmentId: txt(v.investmentId, 64), date: v.date, value: round2(Number(v.value)), createdAt: stamp(v.createdAt) }));

  // Each deleted item goes through the same checks as a live one of its kind.
  const clean = (part, items) => sanitize({ [part]: items }, { settings: {} })[part] || [];
  out.trash = list(d.trash).filter(t => Object.hasOwn(TRASH_KINDS, t.kind)).map(t => {
    const r = { kind: t.kind, deletedAt: stamp(t.deletedAt) || new Date().toISOString(), item: clean(TRASH_KINDS[t.kind], [t.item])[0] };
    if (t.kind === 'investment') r.valuations = clean('valuations', t.valuations);
    if (t.kind === 'committee' || t.kind === 'investment') r.recurring = clean('recurring', t.recurring);
    if (t.kind === 'category') r.moved = (Array.isArray(t.moved) ? t.moved : []).filter(id => typeof id === 'string').map(id => id.slice(0, 64));
    return r;
  }).filter(t => t.item && stillKept(t));
  out.recurring = cleanRecurring(d.recurring);

  for (const k of LATER_PARTS) if (isObj(d[k])) out[k] = plainCopy(d[k]);
  out.budgets = cleanBudgets(d.budgets);
  out.advice = cleanAdvice(d.advice);
  const zakat = cleanZakat(d.zakat);
  if (zakat) out.zakat = zakat; else delete out.zakat;

  const st = isObj(d.settings) ? d.settings : {};
  out.settings = {
    openingDate: isValidDate(st.openingDate) ? st.openingDate : out.settings.openingDate,
    setupDone: st.setupDone === true,
    lastAccount: typeof st.lastAccount === 'string' ? st.lastAccount.slice(0, 64) : null,
  };
  if (st.welcomeSeen === true) out.settings.welcomeSeen = true;
  for (const k of LATER_SETTINGS) if (st[k] != null) out.settings[k] = plainCopy(st[k]);
  const compareRate = numIn(st.compareRate, 0, 100, null);
  if (compareRate !== null) out.settings.compareRate = round2(compareRate); else delete out.settings.compareRate;
  const theme = cleanTheme(st.theme);
  if (theme) out.settings.theme = theme;
  out.updatedAt = stamp(d.updatedAt) || out.updatedAt;
  return out;
}

/** Converts data from the first version (Bank/Cash + a separate savings pool) to version 2. */
function migrateV1(d) {
  const st = isObj(d.settings) ? d.settings : {};
  const oldAccounts = list(d.accounts);
  let accounts = oldAccounts.length
    ? oldAccounts.map(a => ({ ...a, kind: a.kind || (a.id === 'cash' ? 'cash' : 'bank') }))
    : [{ id: 'bank', name: 'Bank', kind: 'bank', emoji: '🏦', opening: st.openingBalance || 0 }, { id: 'cash', name: 'CASH', kind: 'cash', emoji: '💵', opening: 0 }];
  const entries = list(d.entries);
  const first = accounts[0].id;
  const kindOf = id => (accounts.find(a => a.id === id) || {}).kind;
  const needSavings = (st.openingSavings || 0) > 0 || entries.some(e => ['saving', 'withdraw', 'invest'].includes(e.type));
  if (needSavings && !accounts.some(a => a.id === 'savings')) accounts.push({ id: 'savings', name: 'Savings', kind: 'bank', emoji: '🐖', opening: st.openingSavings || 0 });
  const out = [];
  for (const e of entries) {
    const acc = e.accountId || first;
    const base = { id: e.id, amount: e.amount, date: e.date, note: e.note || '', createdAt: e.createdAt || new Date().toISOString(), origin: 'manual' };
    if (e.type === 'expense') {
      const cash = kindOf(acc) === 'cash';
      out.push({ ...base, type: 'expense', action: cash ? 'spend' : 'pos', method: cash ? 'cash' : 'pos', accountId: acc, categoryId: e.categoryId });
    } else if (e.type === 'income') {
      out.push({ ...base, type: 'income', action: kindOf(acc) === 'cash' ? 'found' : 'otherin', source: 'other', accountId: acc });
    } else if (e.type === 'transfer') {
      const atm = kindOf(e.fromAccountId) === 'bank' && kindOf(e.toAccountId) === 'cash';
      out.push({ ...base, type: 'transfer', action: atm ? 'atm' : 'move', method: atm ? 'atm' : 'own', accountId: e.fromAccountId, toAccountId: e.toAccountId });
    } else if (e.type === 'saving') {
      out.push({ ...base, type: 'transfer', action: 'move', method: 'own', accountId: acc, toAccountId: 'savings' });
    } else if (e.type === 'withdraw') {
      out.push({ ...base, type: 'transfer', action: 'move', method: 'own', accountId: 'savings', toAccountId: acc });
    } else if (e.type === 'invest') {
      out.push({ ...base, type: 'invest', action: 'invest', accountId: 'savings', investmentId: e.investmentId });
    }
  }
  return {
    ...d, version: 2, accounts, entries: out,
    settings: { openingDate: st.openingDate || today(), setupDone: !!st.setupDone, lastAccount: null },
  };
}

let db = Store.load();
const persist = () => { const ok = Store.save(db); document.dispatchEvent(new Event('datasaved')); return ok; };

/* ---------------- Calculations ---------------- */

const catById = id => db.categories.find(c => c.id === id) || { id, name: 'Unknown', emoji: '❔', color: '#999' };
const accById = id => db.accounts.find(a => a.id === id) || { id, name: 'Deleted account', emoji: '❔', kind: 'bank' };
const personById = id => db.people.find(p => p.id === id) || { id, name: 'Unknown person' };
const comById = id => db.committees.find(c => c.id === id) || { id, name: 'Deleted committee', installment: 0, months: 0 };
const invById = id => db.investments.find(i => i.id === id) || { id, name: 'Deleted investment' };
/** Banks first, then cash, then credit cards. */
const sortAccounts = () => { const at = a => (isCard(a) ? 2 : a.kind === 'cash' ? 1 : 0); db.accounts.sort((x, y) => at(x) - at(y)); };
const openAccounts = () => db.accounts.filter(a => !a.closed);

const CREDIT_TYPES = ['income', 'borrow', 'repay', 'committee_receive', 'divest'];
const DEBIT_TYPES = ['expense', 'payback', 'lend', 'committee_pay', 'invest'];

/** How an entry changes the balance of one account. */
function delta(e, accId) {
  if (e.type === 'transfer') return (e.toAccountId === accId ? e.amount : 0) - (e.accountId === accId ? e.amount : 0);
  if (e.accountId !== accId) return 0;
  if (CREDIT_TYPES.includes(e.type)) return e.amount;
  if (DEBIT_TYPES.includes(e.type)) return -e.amount;
  return 0;
}
const accountBalance = id => (Number(accById(id).opening) || 0) + sum(db.entries, e => delta(e, id));
/** Money in banks and cash. What is owed on credit cards is counted apart. */
const totalInAccounts = () => sum(moneyAccounts(), a => accountBalance(a.id));

const byType = (list, type) => sum(list.filter(e => e.type === type));

/** How an entry changes the total across all accounts (transfers between own accounts cancel out). */
const netChange = e => e.before === true ? 0 : CREDIT_TYPES.includes(e.type) ? e.amount : DEBIT_TYPES.includes(e.type) ? -e.amount : 0;

/** Money in all accounts when period `r` began: starting balances plus everything before it. */
function moneyAtStart(r) {
  const from = isoDate(r.start);
  const opening = (db.settings.openingDate || today()) < isoDate(r.end) ? sum(db.accounts, a => Number(a.opening) || 0) : 0;
  return opening + sum(db.entries.filter(e => e.date < from), netChange);
}

/** Money you had for period `r` (start + income) against what was spent. Overspent only if spending beat that. */
function available(r, f) {
  const start = moneyAtStart(r);
  const left = start + f.income - f.spent;
  return { start, left, over: left < 0 };
}

/** The saved amount: red only when spending was more than the money available, not just more than this period's income. */
function savedStat(label, f, a) {
  const figure = (name, v, note, cls = '') => `<div class="small muted">${name}</div><div class="big-figure ${cls}">${money(v)}</div>${note ? `<div class="small muted">${note}</div>` : ''}`;
  if (a.over) return figure(label, f.saved, '<span class="bad">Spent more than you had</span>', 'neg');
  // Spending came out of money you already had: not a loss, so no minus sign or red.
  if (f.saved < 0) return figure('Used from earlier money', -f.saved, 'Spent more than the income, covered by money you already had');
  return figure(label, f.saved, f.writeoff ? `After ${money(f.writeoff)} of loans written off` : '');
}
/** A bar of the income: the part spent, then the part saved. Empty without income. */
function incomeBar(f) {
  if (!(f.income > 0)) return '';
  const used = Math.min(100, Math.max(0, (f.spent / f.income) * 100));
  return `<div class="split" aria-hidden="true">${used > 0 ? `<div class="spent" style="flex:${used}"></div>` : ''}${used < 100 ? `<div style="flex:${100 - used}"></div>` : ''}</div>`;
}

/** Start of period + income − spent = left. */
function availableList(a, f, startLabel) {
  return `<ul class="list avail">
    <li><div class="grow">${startLabel}${cards().length ? '<div class="small muted">less what you owed on credit cards</div>' : ''}</div>${secret(a.start, { neg: false })}</li>
    <li><div class="grow">+ Income</div><span class="amt good">${money(f.income)}</span></li>
    <li><div class="grow">− Spent</div><span class="amt">${money(f.spent)}</span></li>
    <li><div class="grow title">Left after spending</div>${secret(a.left, { neg: a.over })}</li>
  </ul>`;
}

/** Income, spending and where the savings went, for a list of entries. */
function flows(list) {
  list = list.filter(e => e.before !== true);
  const forgiven = byType(list, 'forgiven');
  const income = byType(list, 'income') + forgiven;
  const spent = byType(list, 'expense');
  const writeoff = byType(list, 'writeoff');
  const lending = byType(list, 'lend') - byType(list, 'repay') - writeoff;
  const committees = byType(list, 'committee_pay') - byType(list, 'committee_receive');
  const invested = byType(list, 'invest') - byType(list, 'divest');
  const borrowed = byType(list, 'borrow') - byType(list, 'payback') - forgiven; // more or less owed than before
  const saved = income - spent - writeoff;
  return { income, spent, writeoff, saved, lending, committees, invested, borrowed, kept: saved - lending - committees - invested + borrowed };
}

function byCategory(list) {
  const map = new Map();
  for (const e of list) if (e.type === 'expense') map.set(e.categoryId, (map.get(e.categoryId) || 0) + e.amount);
  return [...map.entries()].map(([id, amount]) => ({ id: id ?? '', cat: catById(id), amount })).sort((a, b) => b.amount - a.amount);
}

function personSummary(p) {
  const mine = db.entries.filter(e => e.personId === p.id);
  const lent = byType(mine, 'lend'), returned = byType(mine, 'repay'), writtenOff = byType(mine, 'writeoff');
  return { lent, returned, writtenOff, outstanding: lent - returned - writtenOff, entries: mine.filter(e => !BORROW_TYPES.includes(e.type)), used: mine.length > 0 };
}

function committeeSummary(c) {
  const mine = db.entries.filter(e => e.committeeId === c.id);
  const paid = byType(mine, 'committee_pay'), received = byType(mine, 'committee_receive');
  const paidCount = c.installment ? Math.round(paid / c.installment) : 0;
  const left = Math.max(0, c.months - paidCount);
  const total = c.installment * c.months;
  const net = paid - received;
  const payoutMonth = c.startMonth ? addMonths(c.startMonth, (c.payoutTurn || 1) - 1) : null;
  let status, cls;
  if (received <= 0) { status = `Saving · payout ${payoutMonth ? 'due ' + monthLabel(payoutMonth) : 'turn ' + c.payoutTurn}`; cls = 'growing'; }
  else if (net < -0.5) { status = `Payout received · you still owe ${money(-net)}`; cls = 'stagnant'; }
  else if (left === 0) { status = 'Completed'; cls = 'new'; }
  else { status = 'Payout received'; cls = 'new'; }
  return { paid, received, paidCount, left, total, net, payoutMonth, status, cls, entries: mine };
}

/** An investment today (see returns.js), and how its value changed at the last update. */
function investmentSummary(inv) {
  const s = investmentState(inv), prev = s.vals[s.vals.length - 2];
  return { ...s, lastChange: prev && prev.value > 0 ? ((s.latest.value - prev.value) / prev.value) * 100 : null };
}
const STATUS_LABEL = { growing: 'Growing', stagnant: 'Stagnant', losing: 'Losing', early: 'Too early', new: 'No value yet' };

const lendingOutstanding = () => sum(db.people, p => personSummary(p).outstanding);
const committeesNet = () => sum(db.committees, c => committeeSummary(c).net);
const investmentsValue = () => sum(db.investments, i => investmentSummary(i).current);

/* ---------------- Entry display ---------------- */

function entryTitle(e) {
  switch (e.type) {
    case 'expense': { const c = catById(e.categoryId); return { emoji: c.emoji, name: c.name }; }
    case 'income': { const a = actionById(e.action); return { emoji: a?.emoji || '💰', name: a?.label || SOURCE_LABEL[e.source] || 'Income' }; }
    case 'transfer': return isCard(accById(e.toAccountId)) ? { emoji: '💳', name: `${accById(e.toAccountId).name} bill paid` } : e.method === 'atm'
      ? { emoji: '🏧', name: 'ATM withdrawal' }
      : { emoji: '🔁', name: `${accById(e.accountId).name} → ${accById(e.toAccountId).name}` };
    case 'lend': return { emoji: '🤝', name: 'Lent to ' + personById(e.personId).name };
    case 'repay': return { emoji: '↩️', name: 'Returned by ' + personById(e.personId).name };
    case 'borrow': return { emoji: '🙋', name: 'Borrowed from ' + personById(e.personId).name };
    case 'payback': return { emoji: '🤲', name: 'Paid back to ' + personById(e.personId).name };
    case 'forgiven': return { emoji: '🙋', name: 'Let go by ' + personById(e.personId).name };
    case 'writeoff': return { emoji: '✖️', name: 'Written off: ' + personById(e.personId).name };
    case 'committee_pay': return { emoji: '🗓️', name: 'Committee: ' + comById(e.committeeId).name, short: comById(e.committeeId).name, kind: 'Committee installment' };
    case 'committee_receive': return { emoji: '🎉', name: 'Committee payout: ' + comById(e.committeeId).name };
    case 'invest': return { emoji: '📈', name: 'Invested: ' + invById(e.investmentId).name, short: invById(e.investmentId).name, kind: 'Invested' };
    case 'divest': return { emoji: '💵', name: 'Cashed out: ' + invById(e.investmentId).name };
    default: return { emoji: '❔', name: e.type };
  }
}
/** The small line under an entry's name: what it was, the account, and the date where no day heading shows it. */
function entrySub(e, lead, dated) {
  const parts = lead ? [lead] : [];
  if (e.type === 'transfer' && e.method === 'atm') parts.push(`${accById(e.accountId).name} → ${accById(e.toAccountId).name}`);
  else if (e.accountId && (e.type !== 'transfer' || isCard(accById(e.toAccountId)))) parts.push(accById(e.accountId).name);
  if (e.before === true) parts.push('Before the app');
  if (dated) parts.push(shortDate(e.date));
  return parts.join(' · ');
}

/**
 * A bank-statement view of month `r` for one account (or 'all'): opening balance, money in, money out, closing balance,
 * and each day's money in and out. The opening balance is the starting balance on the day you set it
 * when that falls inside the month. Transfers between your own accounts cancel out under 'all'.
 */
function statement(r, acc) {
  const own = moneyAccounts(), chg = acc === 'all' ? e => sum(own, a => delta(e, a.id)) : e => delta(e, acc);
  const touches = e => acc === 'all' || e.accountId === acc || e.toAccountId === acc;
  const from = isoDate(r.start), to = isoDate(r.end);
  const startDate = db.settings.openingDate || today();
  const openings = acc === 'all' ? sum(own, a => Number(a.opening) || 0) : Number(accById(acc).opening) || 0;
  const started = startDate < to;
  const opening = (started ? openings : 0) + sum(db.entries.filter(e => e.date < from), chg);
  const items = db.entries.filter(e => inRange(e, r) && touches(e));
  const moneyIn = sum(items, e => Math.max(0, chg(e))), moneyOut = sum(items, e => Math.max(0, -chg(e)));
  const spent = sum(items.filter(e => e.type === 'expense' && (acc === 'all' ? !isCard(accById(e.accountId)) : e.accountId === acc)));
  const days = new Map();
  for (const e of items) {
    const d = chg(e);
    const day = days.get(e.date) || { in: 0, out: 0, card: 0 };
    if (acc === 'all' && e.type === 'expense' && isCard(accById(e.accountId))) day.card += e.amount;
    if (d > 0) day.in += d; else day.out -= d;
    days.set(e.date, day);
  }
  const lastDay = isoDate(addDays(r.end, -1));
  return { items, opening, moneyIn, moneyOut, spent, closing: opening + moneyIn - moneyOut, days, started,
    openedMidMonth: started && startDate > from, startDate, current: today() >= from && today() < to, lastDay };
}

/** One entry in a list: signed as it changed one account (`accId`) or all your accounts together. */
/** `amt` writes the amount: money, or veil on a sheet that follows the eye. */
function entryRow(e, accId, dated = false, name = '', amt = money) {
  const t = entryTitle(e);
  const note = (e.note || '').trim(); // the description leads; the category drops to the small line
  const d = accId ? delta(e, accId) : e.type === 'transfer' && isCard(accById(e.toAccountId)) ? -e.amount : netChange(e); // a paid card bill has left your money
  const sub = entrySub(e, name ? '' : note ? t.name : t.kind, dated);
  return `<li class="tap" data-edit="${esc(e.id)}">
    <div class="emoji">${esc(t.emoji)}</div>
    <div class="grow"><div class="entry-name">${esc(note || name || t.short || t.name)}</div>${sub ? `<div class="small muted">${esc(sub)}</div>` : ''}</div>
    <span class="amt ${d > 0 ? 'good' : d < 0 ? '' : 'muted'}">${d ? (d > 0 ? '+' : '−') + amt(Math.abs(d)) : amt(e.amount)}</span></li>`;
}
const sortNewest = list => [...list].sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));

/** A short message at the bottom. `undo` (optional) adds an Undo button; it returns the message to show afterwards. */
function toast(msg, undo) {
  if (Store.failed) { msg = 'Could not save: phone storage is full. Save a backup, then free some space.'; undo = null; }
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  if (undo) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = 'Undo';
    b.onclick = () => { const done = undo(); redrawOpenSheet(); render(); toast(done || 'Could not undo'); };
    t.append(b);
  }
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), undo ? 6000 : 2200);
}
const stat = (label, value, extra = '', cls = '') => `<div class="stat ${cls}"><div class="label">${label}</div><div class="value">${value}</div>${extra}</div>`;

/* ---------------- Spending comparison (Reports) ---------------- */

const MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const spentIn = r => sum(db.entries.filter(e => e.type === 'expense' && inRange(e, r)));
const daysIn = r => Math.max(0, Math.round((r.end - r.start) / 864e5));

/** First day the app knows about: the starting balance date, or an earlier expense. */
function trackingStart() {
  return db.entries.reduce((d, e) => (e.type === 'expense' && e.date < d ? e.date : d), db.settings.openingDate || today());
}

/**
 * Spending in a week, month or year next to the one before it.
 * While the period is still running, both sides stop at the same day ("so far"), so a half-finished
 * month is never compared with a full one. `fair` is false when the earlier period has no spending
 * or began before tracking did.
 */
function compareSpending(kind, anchor) {
  const r = periodRange(kind, anchor);
  const prev = periodRange(kind, shiftAnchor(kind, r.start, -1));
  const now = parseDate(today());
  const current = now >= r.start && now < r.end;
  const from = parseDate(trackingStart());
  const upTo = { start: r.start, end: r.end }, prevUpTo = { start: prev.start, end: prev.end };
  if (current) {
    upTo.end = addDays(now, 1);
    const same = kind === 'year' ? new Date(prev.start.getFullYear(), now.getMonth(), now.getDate() + 1) : addDays(prev.start, daysIn(upTo));
    if (same < prev.end) prevUpTo.end = same;
  }
  const tracked = x => ({ start: from > x.start ? from : x.start, end: x.end });
  const perDay = x => { const n = daysIn(tracked(x)); return n ? spentIn(x) / n : 0; };
  const spent = spentIn(upTo), prevSpent = spentIn(prevUpTo);
  const fair = prevSpent > 0 && from <= prev.start;
  const y = r.start.getFullYear(), py = prev.start.getFullYear();
  const name = x => kind === 'week' ? x.label : kind === 'year' ? x.label : MONTHS_FULL[x.start.getMonth()] + (y === py ? '' : ' ' + x.start.getFullYear());
  return { r, prev, upTo, prevUpTo, current, from, spent, prevSpent, fair, diff: spent - prevSpent,
    partial: !fair && from > prev.start && spentIn(prev) > 0,
    days: daysIn(tracked(upTo)), perDay: perDay(upTo), prevPerDay: perDay(fair ? prevUpTo : prev),
    name: name(r), prevName: kind === 'week' ? (current ? 'last week' : 'the week before') : name(prev) };
}

/** Bars for the chart: 7 days, the month in 7-day blocks, or 12 months, each paired with the period before. */
function spendingBars(kind, c) {
  const bars = [];
  const add = (label, title, prevTitle, a, b) => bars.push({ label, title, prevTitle, range: a, value: spentIn(a), prev: b ? spentIn(b) : 0 });
  if (kind === 'week') {
    for (let i = 0; i < 7; i++) {
      const d = addDays(c.r.start, i), p = addDays(c.prev.start, i);
      const name = x => `${DAYS[x.getDay()]} ${shortDate(isoDate(x))}`;
      add(DAYS[d.getDay()], name(d), name(p), { start: d, end: addDays(d, 1) }, { start: p, end: addDays(p, 1) });
    }
  } else if (kind === 'month') {
    const len = daysIn(c.r), prevLen = daysIn(c.prev);
    for (let i = 0; i < Math.max(len, prevLen); i += 7) {
      const block = (x, n) => {
        const last = Math.min(i + 7, n), m = MONTHS[x.start.getMonth()];
        if (i >= n) return { range: null, days: '', title: '' };
        const days = last === i + 1 ? String(last) : `${i + 1}–${last}`;
        return { range: { start: addDays(x.start, i), end: addDays(x.start, last) }, days, title: `${days} ${m}` };
      };
      const a = block(c.r, len), b = block(c.prev, prevLen);
      // February can be a block shorter than January: keep the earlier month's days as an empty slot
      add(a.days || b.days, a.title || 'No such days', b.title || 'no such days', a.range || { start: c.r.end, end: c.r.end }, b.range);
    }
  } else {
    const y = c.r.start.getFullYear();
    const month = (yr, m) => ({ start: new Date(yr, m, 1), end: new Date(yr, m + 1, 1) });
    for (let m = 0; m < 12; m++) add(MONTHS[m][0], `${MONTHS[m]} ${y}`, `${MONTHS[m]} ${y - 1}`, month(y, m), month(y - 1, m));
  }
  return bars;
}

const diffText = d => Math.round(d) === 0 ? 'the same' : `${money(Math.abs(d))} ${d > 0 ? 'more' : 'less'}`;
const diffCls = d => Math.round(d) === 0 ? 'muted' : d > 0 ? 'bad' : 'good';

function spendingCompareCard(kind, c) {
  const bars = spendingBars(kind, c);
  const max = Math.max(...bars.map(b => Math.max(b.value, b.prev)), 0);
  if (!max) return '<div class="card" id="spend-compare"><h2>Spending compared</h2><div class="empty">No expenses in this period.</div></div>';
  const now = parseDate(today());
  const hasPrev = bars.some(b => b.prev > 0);
  const top = bars.reduce((a, b) => (b.value > a.value ? b : a));
  const running = bars.findIndex(b => now >= b.range.start && now < b.range.end);
  const sel = bars[ui.reportBar] ? ui.reportBar : running >= 0 ? running : bars.indexOf(top);
  const h = v => (v / max) * 100;
  // Twelve columns are too narrow for "141K": the year view drops the unit and names it once below.
  const unit = kind !== 'year' || max < 1e4 ? null : max < 1e7 ? { size: 1e3, name: 'thousands' } : { size: 1e6, name: 'millions' };
  const val = v => { if (!unit) return shortMoney(v); const n = v / unit.size; return String(n < 9.95 ? Math.round(n * 10) / 10 : Math.round(n)); };
  const lastDay = x => shortDate(isoDate(addDays(x.end, -1)));

  let head;
  if (c.fair) {
    head = `<div class="cmp-head ${diffCls(c.diff)}">${Math.round(c.diff) ? (c.diff > 0 ? '▲ ' : '▼ ') : ''}${Math.round(c.diff) ? diffText(c.diff) : 'Same spending'}</div>
      <div class="small muted">${c.current
        ? `${money(c.spent)} up to ${esc(lastDay(c.upTo))}, against ${money(c.prevSpent)} by ${esc(lastDay(c.prevUpTo))}`
        : `${money(c.spent)}, against ${money(c.prevSpent)} in ${esc(c.prevName)}`}</div>`;
  } else {
    head = `<div class="cmp-head">${money(c.spent)}</div><div class="small muted">${c.partial
      ? `You started tracking on ${esc(shortDate(isoDate(c.from)))}, so the totals for ${esc(c.prevName)} are not complete enough to compare.`
      : `Nothing recorded for ${esc(c.prevName)}${c.current ? ' by this point' : ''}, so there is no total to compare with.`}</div>`;
  }

  const b = bars[sel];
  const future = b.range.start > now;
  const inBar = byCategory(db.entries.filter(e => inRange(e, b.range)))[0];
  const barDone = b.range.end <= now;
  const detail = `<div class="cmp-detail" aria-live="polite">
      <div class="row between"><b>${esc(b.title)}</b><span class="amt">${future && !b.value ? 'Still to come' : money(b.value)}</span></div>
      ${hasPrev ? `<div class="row between small muted"><span>${esc(b.prevTitle)}</span><span>${money(b.prev)}</span></div>` : ''}
      ${hasPrev && barDone && b.prev ? `<div class="small ${diffCls(b.value - b.prev)}">${diffText(b.value - b.prev)}</div>` : ''}
      ${inBar ? `<div class="small muted">Mostly ${esc(inBar.cat.emoji)} ${esc(inBar.cat.name)}, ${money(inBar.amount)}</div>` : ''}
    </div>`;

  const expenses = x => byCategory(db.entries.filter(e => inRange(e, x)));
  let movers = [];
  if (c.fair) {
    const m = new Map();
    for (const { id, cat, amount } of expenses(c.upTo)) m.set(id, { id, cat, now: amount, before: 0 });
    for (const { id, cat, amount } of expenses(c.prevUpTo)) m.set(id, { ...(m.get(id) || { id, cat, now: 0 }), before: amount });
    movers = [...m.values()].map(x => ({ ...x, d: x.now - x.before })).filter(x => Math.round(x.d)).sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 4);
  }

  return `<div class="card" id="spend-compare">
      <h2>Spending compared</h2>
      ${head}
      ${hasPrev ? `<div class="cmp-legend small"><span><i class="now"></i>${esc(kind === 'week' && c.current ? 'This week' : c.name)}</span><span><i></i>${esc(c.prevName[0].toUpperCase() + c.prevName.slice(1))}</span></div>` : ''}
      <div class="cmp ${kind}">${bars.map((x, i) => `<button class="cmp-col ${i === sel ? 'on' : ''}" data-bar="${i}" aria-pressed="${i === sel}" aria-label="${esc(`${x.title}: ${money(x.value)}${hasPrev ? `. ${x.prevTitle}: ${money(x.prev)}` : ''}`)}">
        <span class="cmp-plot">${hasPrev ? `<span class="b" style="height:${h(x.prev)}%"></span>` : ''}<span class="b now" style="height:${h(x.value)}%"></span></span>
        <span class="cmp-label">${esc(x.label)}</span>
        <span class="cmp-val">${x.range.start > now && !x.value ? '·' : val(x.value)}</span>
        ${hasPrev ? `<span class="cmp-val prev">${val(x.prev)}</span>` : ''}</button>`).join('')}</div>
      ${unit ? `<div class="small muted right">Rs, in ${unit.name}</div>` : ''}
      ${detail}
      <div class="stats">
        ${stat('Average per day', money(c.perDay), c.prevPerDay ? `<div class="small muted">${c.fair ? 'was' : esc(c.prevName) + ':'} ${money(c.prevPerDay)}</div>` : '')}
        ${stat(kind === 'year' ? 'Highest month' : kind === 'month' ? 'Highest days' : 'Highest day', money(top.value), top.value ? `<div class="small muted">${esc(top.title)}</div>` : '')}
      </div>
      ${movers.length ? `<h3 class="cmp-sub">What changed most</h3>
      <ul class="list">${movers.map(x => `<li class="${x.now ? 'tap' : ''}"${x.now ? ` data-spend="cat:${esc(x.id)}"` : ''}><div class="emoji">${esc(x.cat.emoji)}</div>
        <div class="grow"><div class="title">${esc(x.cat.name)}</div><div class="small muted">${numFmt.format(x.before)} → ${numFmt.format(x.now)}</div></div>
        <span class="amt ${diffCls(x.d)}">${x.d > 0 ? '+' : '−'}${money(Math.abs(x.d))}</span>${x.now ? '<span class="muted">›</span>' : ''}</li>`).join('')}</ul>` : ''}
    </div>`;
}

/* ---------------- Views ---------------- */

// Balances start hidden on every launch; one eye in the top bar shows or hides them all.
const ui = { tab: 'home', reportKind: 'month', reportAnchor: new Date(), reportBar: null, reportView: 'spending', reportOpen: null, historyAnchor: new Date(), historyAcc: 'all',
  historyDays: {}, // days the user opened or closed in History (date: true or false); otherwise only the newest day is open
  showAmounts: false, hasSecrets: false, banksOpen: false, budgetsOpen: false,
  search: null, // what is searched for on the History tab, or null
  settingsPage: null, // a key of SETTINGS_PAGES, or null for the list
  pageFrom: 'settings', pageScroll: 0,
  pageParent: null }; // where that page was opened, to go back to; pageParent is the page it was opened from, if any
const TITLES = { home: 'Home', history: 'History', reports: 'Reports', invest: 'Savings', settings: 'Settings' };
const SUBTITLES = { history: 'Every entry, day by day', reports: 'Where your money goes', invest: 'What you own today', settings: 'Your money, data and app' };
// Icons are CSS masks (see .ic in styles.css), so views hold no <svg> elements.
const ICON = { eye: '<i class="ic ic-eye"></i>', eyeOff: '<i class="ic ic-eye-off"></i>', close: '<i class="ic ic-close"></i>', chevron: '<i class="ic ic-chev"></i>' };
const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
/** A balance that stays masked until amounts are shown. */
function secret(v, { neg = v < 0 } = {}) {
  ui.hasSecrets = true;
  const on = ui.showAmounts;
  return `<span class="amt ${on && neg ? 'bad' : ''} ${on ? '' : 'masked'}">${on ? money(v) : 'Rs ••••••'}</span>`;
}
/** The same, for an amount inside a line of small text. */
const secretText = v => { ui.hasSecrets = true; return ui.showAmounts ? money(v) : 'Rs ••••'; };
/** An amount on a sheet. It shows and hides in place, so nothing typed or scrolled on the sheet is lost. */
const veil = v => { const shown = money(v); return `<span class="veil" data-shown="${shown}">${ui.showAmounts ? shown : 'Rs ••••'}</span>`; };
/** The same eye as in the top bar, which a sheet covers. */
const sheetEye = () => `<button type="button" class="sheet-x" data-eye aria-label="${ui.showAmounts ? 'Hide' : 'Show'} amounts" aria-pressed="${ui.showAmounts}">${ui.showAmounts ? ICON.eyeOff : ICON.eye}</button>`;
function toggleAmounts(show = !ui.showAmounts) {
  ui.showAmounts = show; render();
  for (const x of document.querySelectorAll('#sheet .veil')) x.textContent = show ? x.dataset.shown : 'Rs ••••';
  const eye = $('#sheet [data-eye]'); if (!eye) return;
  const focused = document.activeElement === eye;
  eye.outerHTML = sheetEye();
  if (focused) $('#sheet [data-eye]').focus();
}

function renderTopbar() {
  const inPage = ui.tab === 'settings' && ui.settingsPage, searching = ui.tab === 'history' && ui.search;
  const back = inPage || searching;
  $('#back').hidden = !back; $('.topbar-logo').hidden = !!back;
  $('#close-app').hidden = !!back; // next to the back arrow it would look like it closes only the page
  $('#back').setAttribute('aria-label', `Back to ${searching ? 'History' : ui.pageParent ? SETTINGS_PAGES[ui.pageParent.page].title : TITLES[ui.pageFrom]}`);
  $('#title').textContent = ui.tab === 'home' ? greeting() : inPage ? SETTINGS_PAGES[ui.settingsPage].title : searching ? 'Search' : TITLES[ui.tab];
  $('#subtitle').textContent = inPage ? SETTINGS_PAGES[ui.settingsPage].sub || 'Settings' : searching ? 'Every month in one list' : ui.tab === 'home' ? new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) : SUBTITLES[ui.tab] || '';
  const eye = $('#eye-all');
  eye.hidden = !ui.hasSecrets;
  eye.innerHTML = ui.showAmounts ? ICON.eyeOff : ICON.eye;
  eye.setAttribute('aria-label', ui.showAmounts ? 'Hide amounts' : 'Show amounts');
  eye.setAttribute('aria-pressed', String(ui.showAmounts));
}

/** Rows that open something are announced as buttons and reachable by keyboard, unless they hold a button of their own. */
function tapRowsAsButtons(root) {
  for (const li of root.querySelectorAll('li.tap')) {
    if (li.querySelector('button')) continue;
    // The button is inside the row, so the list is still read as a list.
    const inner = document.createElement('div');
    inner.className = 'tap-in'; inner.tabIndex = 0; inner.setAttribute('role', 'button');
    if (li.hasAttribute('aria-expanded')) { inner.setAttribute('aria-expanded', li.getAttribute('aria-expanded')); li.removeAttribute('aria-expanded'); }
    inner.append(...li.childNodes); li.append(inner);
  }
}
document.addEventListener('keydown', ev => {
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('.tap-in')) { ev.preventDefault(); ev.target.click(); }
});
// The + button would cover amounts, so it steps aside while scrolling down and returns on the way up.
let lastScroll = 0;
window.addEventListener('scroll', () => {
  const y = Math.max(0, window.scrollY);
  if (Math.abs(y - lastScroll) < 8) return;
  $('#fab').classList.toggle('away', y > lastScroll && y > 40);
  lastScroll = y;
}, { passive: true });

// --topbar-h is how tall the top bar is now: its text can wrap. Headings that stay in view stop right below it.
new ResizeObserver(() => document.documentElement.style.setProperty('--topbar-h', `${$('.topbar').offsetHeight}px`)).observe($('.topbar'));

/** With large text on the phone, some rows get another layout (.big-text in styles.css). Measured, because Android enlarges text without telling the page. */
function checkTextSize() {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;font-size:1rem;line-height:1';
  probe.textContent = 'x'; document.body.append(probe);
  const scale = probe.offsetHeight / 16; probe.remove();
  document.documentElement.classList.toggle('big-text', scale >= 1.15);
  document.documentElement.classList.toggle('huge-text', scale >= 1.45);
}
checkTextSize();
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkTextSize(); });
window.addEventListener('resize', checkTextSize);

let shownPage = null; // the settings page now on screen
function render() {
  ui.hasSecrets = false;
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === (SETTINGS_PAGES[ui.settingsPage]?.sub ? ui.pageFrom : ui.tab)));
  const name = ui.tab === 'settings' ? ui.settingsPage : null, page = SETTINGS_PAGES[name];
  if (!page?.keep || shownPage !== name) {
    $('#view').innerHTML = VIEWS[ui.tab]();
    if (page?.mount) page.mount($('#view').firstElementChild);
    tapRowsAsButtons($('#view'));
  }
  shownPage = name;
  $('#fab').classList.remove('away');
  $('#fab').hidden = ui.tab === 'settings'; // it would cover the last rows
  renderTopbar();
}

function moneyRows(accs) {
  const row = a => `
    <li class="tap" data-accview="${esc(a.id)}"><div class="emoji">${esc(a.emoji)}</div><div class="grow title">${esc(a.name)}</div>
      ${secret(accountBalance(a.id))}<span class="muted">›</span></li>`;
  const banks = accs.filter(a => a.kind !== 'cash' && !isCard(a)), others = accs.filter(a => a.kind === 'cash'), owed = cardRows(accs.filter(isCard));
  if (!banks.length) return others.map(row).join('') + owed;
  const open = ui.banksOpen;
  return `
    <li class="tap bank-group ${open ? 'open' : ''}" data-banks aria-expanded="${open}"><div class="emoji">🏦</div>
      <div class="grow"><div class="title">Bank accounts</div><div class="small muted">${banks.length} account${banks.length === 1 ? '' : 's'}</div></div>
      ${secret(sum(banks, a => accountBalance(a.id)))}<span class="chev muted">${ICON.chevron}</span></li>
    ${open ? `<li class="bank-sub"><ul class="list">${banks.map(row).join('')}</ul></li>` : ''}
    ${others.map(row).join('')}${owed}`;
}

function savingsBreakdown(f) {
  const lent = f.lending + f.writeoff; // a loan written off is a loss, not money that came back
  const row = (label, v, hint, cls = v < 0 ? 'bad' : '') => `<li><div class="grow"><div>${label}</div>${hint ? `<div class="small muted">${hint}</div>` : ''}</div><span class="amt ${cls}">${money(v)}</span></li>`;
  return `<ul class="list">
    ${f.kept >= 0 ? row('Kept in your accounts', f.kept) : row('Taken from your accounts', -f.kept, 'money you already had')}
    ${f.committees ? (f.committees > 0 ? row('Into committees', f.committees) : row('Committee payout received', f.committees, 'you pay this back in later installments')) : ''}
    ${lent ? (lent > 0 ? row('Lent out', lent, 'less what came back') : row('Loans returned to you', lent, 'back in your accounts, so not new savings', '')) : ''}
    ${f.writeoff ? row('Loans written off', -f.writeoff, 'will not come back') : ''}
    ${f.invested ? row('Into investments', f.invested) : ''}
    ${f.borrowed ? row(f.borrowed > 0 ? 'Less: borrowed' : 'Loans paid back', -f.borrowed, f.borrowed > 0 ? 'to be paid back later' : '') : ''}
  </ul>`;
}

/** This month on Home: what was spent, how much of the income that is, and the biggest areas. Each figure appears once. */
function monthCard(r, f, cats) {
  const over = f.saved < 0 && available(r, f).over;
  const right = over ? '<b class="bad">Spent more than you had</b>'
    : f.saved < 0 ? `<b>${money(-f.saved)} from earlier money</b>`
    : `<b class="saved">Saved ${money(f.saved)}</b>`;
  return `<div class="card" id="month-card">
        <div class="card-top"><h2>${esc(r.label)}</h2><button class="link-btn" data-seeall>Full report ›</button></div>
        ${spentHead('Spent so far', f.spent, compareSpending('month', r.start))}
        ${incomeBar(f)}
        <div class="split-text small"><span class="muted">${f.income > 0 ? `of ${money(f.income)} income` : 'No income recorded yet'}</span>${f.income > 0 || f.saved < 0 ? right : ''}</div>
        ${cats.length ? `<div class="form-label area-label">Biggest areas</div><ul class="list">${cats.slice(0, 3).map(c => areaRow(c, f.spent, 'data-period="home"')).join('')}</ul>`
          : '<div class="empty">No expenses yet this month.<br>Tap <b>+</b> to add one.</div>'}
      </div>`;
}
/** The total spent and, next to it, the average per day: up to today, and from the day tracking started if that is later. */
function spentHead(label, total, c) {
  const avg = c.perDay > 0 && c.days > 1 ? `<div class="per-day"><div class="small muted">Average per day</div><b>${money(c.perDay)}</b>
          <div class="small muted">${c.days} days${c.from > c.r.start ? ` since ${esc(shortDate(isoDate(c.from)))}` : ''}</div></div>` : '';
  return `<div class="spent-head"><div><div class="small muted">${label}</div><div class="big-figure">${money(total)}</div></div>${avg}</div>`;
}
/** One category with its amount and its share of `total`; tapping it lists the expenses. */
const areaRow = ({ id, cat, amount }, total, attrs = '') => `
          <li class="tap" data-spend="cat:${esc(id)}" ${attrs}><div class="emoji">${esc(cat.emoji)}</div>
            <div class="grow"><div class="row between"><span class="area-name">${esc(cat.name)}</span><span class="amt">${money(amount)}</span></div>
            <div class="row"><div class="bar grow"><div style="width:${(amount / total) * 100}%;background:${esc(cat.color)}"></div></div><span class="small muted area-share">${Math.round((amount / total) * 100)}%</span></div></div><span class="muted">›</span></li>`;

/* The three tabs of Reports. */
const REPORT_TABS = { spending: 'Spending', compared: 'Compared', savings: 'Savings' };

const methodName = m => METHOD_LABEL[m] || m;
/** Spending per account, split by payment method. `shared` has the totals of the methods used with more than one account. */
function paidWith(expenses) {
  const totals = (list, keyOf) => {
    const m = new Map();
    for (const e of list) m.set(keyOf(e), (m.get(keyOf(e)) || 0) + e.amount);
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  const byAccount = new Map(), method = e => e.method || 'other';
  for (const e of expenses) { const id = String(e.accountId ?? ''); if (!byAccount.has(id)) byAccount.set(id, []); byAccount.get(id).push(e); }
  const accounts = [...byAccount].map(([id, list]) => ({ id, amount: sum(list), methods: totals(list, method) })).sort((a, b) => b.amount - a.amount);
  return { accounts, shared: totals(expenses, method).filter(([m]) => accounts.filter(a => a.methods.some(([x]) => x === m)).length > 1) };
}
/** Every area with its share, then how it was paid, which opens in place. */
function spendingReport(items, c) {
  const expenses = items.filter(e => e.type === 'expense'), total = sum(expenses), cats = byCategory(items);
  if (!cats.length) return '<div class="card" id="where-money"><div class="empty">No expenses in this period.</div></div>';
  const than = c.current ? `by ${shortDate(isoDate(addDays(c.prevUpTo.end, -1)))}` : `in ${c.prevName}`;
  const change = !c.fair ? '' : Math.round(c.diff) ? `${c.diff > 0 ? '▲' : '▼'} ${diffText(c.diff)} than ${than}` : `The same as ${than}`;
  const paid = paidWith(expenses), open = ui.reportOpen === 'paid';
  const row = (key, name, sub, v) => `<li class="tap" data-spend="${esc(key)}"><div class="grow"><div class="entry-name">${esc(name)}</div>${sub ? `<div class="small muted">${esc(sub)}</div>` : ''}</div><span class="amt">${money(v)}</span><span class="muted">›</span></li>`;
  const accRow = ({ id, amount, methods }) => {
    const a = accById(id), names = methods.map(([m, v]) => methodName(m) + (methods.length > 1 ? ` ${money(v)}` : ''));
    return row('acc:' + id, `${a.emoji} ${a.name}`, methods.length === 1 && methods[0][0] === 'cash' ? '' : names.join(' · '), amount);
  };
  return `<div class="card" id="where-money">
        ${spentHead(c.current ? 'Spent so far' : 'Spent', total, c)}
        ${change ? `<div class="small ${diffCls(c.diff)}">${esc(change)}</div>` : ''}
        <ul class="list areas">${cats.map(x => areaRow(x, total)).join('')}</ul>
      </div>
      <div class="card section"><ul class="list">
        <li class="tap ${open ? 'open' : ''} fold" data-repopen="paid" aria-expanded="${open}"><div class="emoji">💳</div>
          <div class="grow"><div>How you paid</div><div class="small muted">${paid.accounts.map(x => `${esc(accById(x.id).name)} ${Math.round((x.amount / total) * 100)}%`).join(', ')}</div></div><span class="chev muted">${ICON.chevron}</span></li>
        ${open ? `<li class="bank-sub"><ul class="list">${paid.accounts.map(accRow).join('')}${paid.shared.map(([m, v]) => row('method:' + m, methodName(m), 'All accounts together', v)).join('')}</ul></li>` : ''}
      </ul></div>`;
}

/** What was saved, where it went, and how it changed the money in your accounts. */
function savingsReport(kind, r, f, current) {
  const spentShare = Math.round((f.spent / f.income) * 100);
  return `<div class="card">
        ${savedStat(current ? 'Saved so far' : 'Saved', f, available(r, f))}
        ${incomeBar(f)}
        ${f.income > 0 ? `<div class="split-text small"><span class="muted">Spent ${spentShare}% of income</span>${f.saved > 0 ? `<b class="saved">Saved ${Math.round((f.saved / f.income) * 100)}%</b>` : ''}</div>`
          : '<div class="split-text small muted">No income in this period.</div>'}
      </div>
      ${f.saved || f.committees || f.lending || f.invested || f.borrowed ? `<div class="card"><h2>Where the savings went</h2>${savingsBreakdown(f)}</div>` : ''}
      <div class="card"><h2>Your money this ${kind}</h2>${availableList(available(r, f), f, `Money at start of ${kind}`)}</div>`;
}

const VIEWS = {
  home() {
    const r = periodRange('month', new Date());
    const month = db.entries.filter(e => inRange(e, r));
    const f = flows(month);
    const recent = sortNewest(db.entries).slice(0, 4);
    const accs = db.accounts.filter(a => !a.closed || Math.abs(accountBalance(a.id)) > 0.5);
    return `${updateCard()}${anythingDue() ? dueCard() + backupReminder() : backupReminder() + dueCard()}
      <div class="card money-card">
        <div class="money-head"><div class="grow"><div class="money-label">Your money</div>
          <div class="money-total">${secret(totalInAccounts())}</div></div>${advisorButton()}</div>
        <ul class="list money-list">${moneyRows(accs)}</ul>
      </div>
      ${monthCard(r, f, byCategory(month))}
      <div class="card">
        <div class="card-top"><h2>Recent</h2>${recent.length ? '<button class="link-btn" data-go="history">See all ›</button>' : ''}</div>
        ${recent.length ? `<ul class="list">${recent.map(e => entryRow(e)).join('')}</ul>` : '<div class="empty">Nothing recorded yet.</div>'}
      </div>
      ${budgetCard()}`;
  },

  history() {
    if (ui.search) return searchView();
    const r = periodRange('month', ui.historyAnchor);
    const acc = ui.historyAcc;
    const st = statement(r, acc);
    const items = sortNewest(st.items);
    const groups = new Map();
    for (const e of items) { if (!groups.has(e.date)) groups.set(e.date, []); groups.get(e.date).push(e); }
    const box = (label, value) => `<div><div class="label">${label}</div>${value}</div>`;
    const dates = [...groups.keys()], isOpen = date => ui.historyDays[date] ?? date === dates[0]; // the newest day starts open
    const allOpen = dates.every(isOpen);
    const day = date => {
      const list = groups.get(date), open = isOpen(date), { in: got, out, card } = st.days.get(date);
      const moved = got || out || card ? 0 : sum(list.filter(e => e.type === 'transfer'));
      const totals = [out && `<span>Out ${money(out)}</span>`, card && `<span>Card ${money(card)}</span>`, got && `<span class="good">In ${money(got)}</span>`, moved && `<span>Moved ${money(moved)}</span>`].filter(Boolean).join(' ');
      return `<section class="card day ${open ? 'open' : ''}"><h2><button type="button" class="day-line" data-day="${esc(date)}" aria-expanded="${open}">
          <span class="grow"><span class="day-date">${esc(prettyDate(date).replace(/ \d{4}$/, ''))}</span> <span class="day-count">${entriesText(list.length)}</span></span>
          <span class="day-total">${totals}</span><span class="chev muted">${ICON.chevron}</span></button></h2>
        ${open ? `<ul class="list">${list.map(e => entryRow(e, acc === 'all' ? null : acc)).join('')}</ul>` : ''}</section>`;
    };
    return `
      ${searchRow()}
      <div class="chips scroll">${[{ id: 'all', name: 'All', emoji: '' }, ...db.accounts].map(a => `<button class="chip ${a.id === acc ? 'active' : ''}" data-histacc="${esc(a.id)}" aria-pressed="${a.id === acc}">${esc(a.emoji)} ${esc(a.name)}</button>`).join('')}</div>
      <div class="period-nav"><button data-hist="-1" aria-label="Previous month">‹</button><strong>${esc(r.label)}</strong><button data-hist="1" aria-label="Next month" ${hasLater(r) ? '' : 'disabled'}>›</button></div>
      <div class="card statement">
        ${st.started || st.opening ? `<div class="figures">
          ${box(`Opening, ${esc(shortDate(st.openedMidMonth ? st.startDate : isoDate(r.start)))}`, secret(st.opening))}
          ${box(`Closing, ${st.current ? 'so far' : esc(shortDate(st.lastDay))}`, secret(st.closing))}
          ${box('Money in', `<span class="amt good">${st.moneyIn ? '+' : ''}${money(st.moneyIn)}</span>`)}
          ${box('Money out', `<span class="amt">${st.moneyOut ? '−' : ''}${money(st.moneyOut)}</span>`)}
        </div>` : `<div class="empty">You started tracking on ${esc(prettyDate(st.startDate))}, so there is no balance for this month.</div>`}
      </div>
      ${items.length ? `${dates.length > 1 ? `<div class="days-head"><span class="muted">${dates.length} days with entries</span><button type="button" class="link-btn" data-alldays="${allOpen ? 'close' : 'open'}">${allOpen ? 'Close all' : 'Open all'}</button></div>` : ''}
      <div class="days">${dates.map(day).join('')}</div>` : '<div class="empty">No entries in this month.</div>'}`;
  },

  reports() {
    const k = ui.reportKind, r = periodRange(k, ui.reportAnchor), tab = ui.reportView;
    const items = db.entries.filter(e => inRange(e, r));
    const cmp = compareSpending(k, ui.reportAnchor);
    return `
      <div class="seg">${['week', 'month', 'year'].map(x => `<button data-kind="${x}" class="${x === k ? 'active' : ''}" aria-pressed="${x === k}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}</div>
      <div class="period-nav"><button data-rep="-1" aria-label="Previous">‹</button><strong>${esc(r.label)}</strong><button data-rep="1" aria-label="Next" ${hasLater(r) ? '' : 'disabled'}>›</button></div>
      <div class="chips rep-tabs">${Object.entries(REPORT_TABS).map(([id, name]) => `<button class="chip ${id === tab ? 'active' : ''}" data-repview="${id}" aria-pressed="${id === tab}">${name}</button>`).join('')}</div>
      ${tab === 'compared' ? spendingCompareCard(k, cmp) : tab === 'savings' ? savingsReport(k, r, flows(items), cmp.current) : spendingReport(items, cmp)}
      ${k === 'month' ? reportPdfButton(r) : ''}`;
  },

  invest() {
    const month = periodRange('month', new Date()), f = flows(db.entries.filter(e => inRange(e, month)));
    const lend = lendingOutstanding(), com = committeesNet(), inv = investmentsValue(), acc = totalInAccounts();
    const parts = [['Accounts', acc, 'acc'], ['Investments', inv, 'inv'], [com < 0 ? 'Committees, still to pay' : 'Committees', com, 'com'], ['Lent out', lend, 'lend']];
    const owe = borrowedOutstanding(); // what is owed is taken off, and has no part in the bar
    if (Math.abs(owe) > 0.5) parts.push(['Borrowed', -owe, 'owe']);
    if (Math.abs(cardsOwed()) > 0.5) parts.push(['Credit cards', -cardsOwed(), 'owe']);
    const people = db.people.filter(p => !isBorrowerOnly(p)).map(p => ({ p, s: personSummary(p) })).sort((a, b) => b.s.outstanding - a.s.outstanding);
    const section = (title, add, rows, none, after = '') => `
      <div class="card section">
        <div class="card-top"><h2>${title}</h2>${add}</div>
        ${rows.length ? `<ul class="list">${rows.join('')}</ul>` : `<div class="empty">${none}</div>`}${after}
      </div>`;
    const row = (attr, emoji, name, sub, right) => `
          <li class="tap" ${attr}>${emoji ? `<div class="emoji">${emoji}</div>` : ''}
            <div class="grow"><div class="area-name">${name}</div><div class="small muted">${sub}</div></div>
            <div class="right">${right}</div><span class="muted">›</span></li>`;
    return `
      <div class="card money-card">
        <div class="money-label">What you own (net worth)</div>
        <div class="money-total">${secret(acc + lend + com + inv - owe - cardsOwed())}</div>
        <div class="split" aria-hidden="true">${ui.showAmounts ? parts.filter(([, v]) => v > 0).map(([, v, c]) => `<div class="own-${c}" style="flex:${v}"></div>`).join('') : ''}</div>
        <div class="figures">${parts.map(([name, v, c]) => `<div><div class="label"><i class="own-${c}"></i>${name}</div>${secret(v)}</div>`).join('')}</div>
      </div>
      <div class="card section"><ul class="list">${f.saved < 0
        ? row('data-savedmonth', '🌱', 'Used from earlier money', 'Spent more than the income this month', secret(-f.saved))
        : row('data-savedmonth', '🌱', 'Saved this month', f.income > 0 ? `${Math.round((f.saved / f.income) * 100)}% of income` : 'No income recorded yet', secret(f.saved))}</ul></div>
      ${beforeNotice()}
      ${section('Investments', '<button class="link-btn" data-newinv>+ Add</button>', db.investments.map(i => {
        const s = investmentSummary(i);
        return row(`data-inv="${esc(i.id)}"`, '', esc(i.name), `${returnText(s)} <span class="badge ${s.status}">${STATUS_LABEL[s.status]}</span>`, secret(s.current));
      }), 'No investments yet.', db.investments.length ? compareRateRow() : '')}
      ${section('Committees', '<button class="link-btn" data-newcom>+ Add</button>', db.committees.map(c => {
        const s = committeeSummary(c);
        return row(`data-com="${esc(c.id)}"`, '🗓️', esc(c.name), `${s.paidCount} of ${esc(c.months)} paid · ${s.received > 0 ? (s.net < -0.5 ? 'payout received, you still owe' : s.left ? 'payout received' : 'completed') : `payout ${s.payoutMonth ? esc(monthLabel(s.payoutMonth)) : 'turn ' + esc(c.payoutTurn)}`}`, secret(s.net));
      }), 'No committees yet.')}
      ${section('Lending', '<button class="link-btn" data-new="lend">+ Lend</button>', people.map(({ p, s }) =>
        row(`data-person="${esc(p.id)}"`, '🤝', esc(p.name), `Returned ${secretText(s.returned)} of ${secretText(s.lent)}`,
          `${secret(s.outstanding)}<div class="small muted">${s.outstanding > 0.5 ? 'owes you' : 'settled'}</div>`)), 'No one owes you money.')}
      ${borrowSection(section, row)}
      <div class="card section"><ul class="list">${zakatRow(row)}</ul></div>`;
  },

  settings: () => (ui.settingsPage ? SETTINGS_PAGES[ui.settingsPage].html() : settingsList()),
};

/* ---------------- Settings ---------------- */

// The first screen is a short list: one row per subject, with its current state on the right.
// Every row opens a page (data-page), never a sheet: sheets are for adding, editing or confirming
// one thing from inside a page. To add a setting, put it on the page it belongs to, or add a page
// here and a row to one of the groups. A page has:
//   html()     what it shows; drawn again whenever the data changes
//   mount(el)  optional: adds events to its first element, after each drawing
//   keep       optional: it holds typed text, so it is drawn only when opened
//   asks       optional: leaving after typing asks first
//   sub        optional: the line under the title, for a page that is not a setting

const SETTINGS_PAGES = {
  accounts: { title: 'Accounts', html: () => `
      <div class="card">
        <ul class="list">${db.accounts.map(a => `
          <li class="tap" data-acct="${esc(a.id)}"><div class="emoji">${esc(a.emoji)}</div>
            <div class="grow"><div class="title">${esc(a.name)}${a.closed ? ' <span class="small muted">(closed)</span>' : ''}</div><div class="small muted">${isCard(a) ? 'Credit card' : a.kind === 'cash' ? 'Cash' : 'Bank'} · started with ${secretText(a.opening || 0)}</div></div>
            ${secret(accountBalance(a.id))}<span class="muted">›</span></li>`).join('')}</ul>
        <div class="row between small" style="margin-top:6px"><span class="muted">Starting balances as of</span><span>${esc(prettyDate(db.settings.openingDate || today()))}</span></div>
        <div class="btn-row"><button class="btn secondary" data-newacct>+ Add account</button><button class="btn secondary" data-setup>Change starting balances</button></div>
      </div>` },
  categories: { title: 'Expense categories', html: () => `
      <div class="card">
        <button class="btn secondary" data-newcat>+ Add category</button>
        <ul class="list" style="margin-top:6px">${db.categories.map(c => `
          <li class="tap" data-cat="${esc(c.id)}"><div class="emoji">${esc(c.emoji)}</div><div class="grow title">${esc(c.name)}</div><span class="muted">›</span></li>`).join('')}</ul>
      </div>` },
  budgets: { title: 'Budgets', html: () => budgetForm(), mount: el => mountBudgetForm(el), keep: true, asks: true },
  advisor: { title: 'Advisor', sub: 'What to do next with your money', html: () => advisorPage(), mount: () => AdviceSeen.set(adviceNow(adviceFigures()).map(hiddenKey)) },
  advisorset: { title: 'Advisor settings', sub: 'Safety money and reminder', html: () => advisorSettingsPage(), mount: el => mountAdvisorSettings(el) },
  recurring: { title: 'Recurring entries', html: () => recurringPage(), mount: el => mountRecurringPage(el) },
  backup: { title: 'Backup', html: () => driveCard() + backupCard() },
  statement: { title: 'Monthly statement', html: () => statementCard() },
  trash: { title: 'Recently deleted', html: () => trashPage(), mount: el => mountTrashPage(el) },
  wipe: { title: 'Delete all data', html: () => wipePage(), mount: el => mountWipePage(el), keep: true },
  theme: { title: 'App theme', html: () => themePage(), mount: el => mountThemePage(el) },
  lock: { title: 'App lock', html: () => lockPage() },
  app: { title: updater ? 'App updates' : 'Install on your phone', html: () => (updater ? updateSettingsCard() : `<div class="card">
        <p class="small muted" style="margin:0"><b>Android (Chrome):</b> menu ⋮ → <i>Install app</i> or <i>Add to Home screen</i>.<br>
        <b>iPhone (Safari):</b> Share button → <i>Add to Home Screen</i>.</p>
      </div>`) },
};

function settingsList() {
  /** `icon` is an emoji or ready-made HTML; `value` is the state shown on the right. */
  const row = (attr, icon, title, value = '', cls = '') => `
          <li><button type="button" class="set-row ${cls}" ${attr}>${icon.startsWith('<') ? icon : `<span class="emoji">${icon}</span>`}
            <span class="set-name">${title}</span><span class="set-value">${value}</span><span class="muted">›</span></button></li>`;
  const group = (title, rows) => `
      <h2 class="set-head">${title}</h2>
      <div class="card set-card"><ul class="list">${rows.join('')}</ul></div>`;
  const theme = currentTheme(), open = db.accounts.filter(a => !a.closed).length, recurring = activeRecurring().length;
  const backedUp = BackupLog.get().at, deleted = trashCount();
  const newVersion = UPDATE_STATES.includes(upd.state) && upd.info;
  return group('Money', [
    row('data-page="accounts"', '🏦', 'Accounts', open),
    row('data-page="categories"', '🏷️', 'Expense categories', db.categories.length),
    row('data-page="budgets"', '🎯', 'Budgets', budgetCount() ? `${budgetCount()} set` : 'None'),
    row('data-page="recurring"', '🔁', 'Recurring entries', recurring || 'None'),
  ]) + group('Your data', [
    row('data-page="backup"', '🛟', 'Backup', backedUp ? agoText(daysSince(backedUp)) : 'None yet'),
    row('data-page="statement"', '📧', 'Monthly statement', !statementMail ? 'Off' : mailError ? '<span class="bad">Problem</span>' : 'On'),
    row('data-page="trash"', '♻️', 'Recently deleted', deleted || 'Empty'),
    row('data-page="wipe"', '🗑️', 'Delete all data', '', 'bad'),
  ]) + group('App', [
    row('data-page="theme"', `<span class="theme-dot pat" data-pat="${theme.pattern}" style="${gradientOf(theme)}"></span>`, 'App theme', themeName(theme)),
    ...(Lock.plugin ? [row('data-page="lock"', '🔒', 'App lock', Lock.on ? 'On' : 'Off')] : []),
    updater ? row('data-page="app"', '⬆️', 'App updates', newVersion ? '<span class="badge growing">New version</span>' : esc(upd.current))
      : row('data-page="app"', '📲', 'Install on your phone'),
  ]);
}

// Like an open sheet, a settings page owns one browser history entry, so the phone's back gesture returns to the list.
let pageTyped = false; // something was typed on a page that asks before leaving
function openSettingsPage(page) {
  if (!SETTINGS_PAGES[page]) return;
  if (!ui.settingsPage) Object.assign(ui, { pageFrom: ui.tab, pageScroll: window.scrollY, pageParent: null });
  else if (ui.settingsPage !== page) ui.pageParent = { page: ui.settingsPage, scroll: window.scrollY };
  Object.assign(ui, { tab: 'settings', settingsPage: page });
  shownPage = null; pageTyped = false;
  if (!(history.state && history.state.page)) history.pushState({ page: true }, '');
  render(); slideIn(); window.scrollTo(0, 0);
}
const mayLeavePage = () => !pageTyped || confirm('Leave without saving? What you typed will be lost.');
/** Back to the page, the list or the tab that opened this page, at the place it was left. */
function leaveSettingsPage() {
  const parent = ui.pageParent;
  if (!parent) { showTab(ui.pageFrom, ui.pageScroll); return; }
  if (!mayLeavePage()) return;
  pageTyped = false; shownPage = null;
  Object.assign(ui, { settingsPage: parent.page, pageParent: null });
  if (!(history.state && history.state.page)) history.pushState({ page: true }, '');
  render(); slideIn(); window.scrollTo(0, parent.scroll);
}
/** Shows a tab from its top, leaving any settings page. */
function showTab(tab, scroll = 0) {
  if (!mayLeavePage()) return;
  pageTyped = false;
  const page = ui.settingsPage;
  if (page || ui.search) {
    ui.settingsPage = ui.search = ui.pageParent = null;
    if (history.state && history.state.page) { ownBackPending = true; history.back(); }
  }
  ui.tab = tab; render(); if (page) slideIn(); window.scrollTo(0, scroll);
}
/** The same short movement for every page that opens or closes. */
function slideIn() {
  const v = $('#view');
  v.classList.remove('page-in'); void v.offsetWidth; v.classList.add('page-in');
}

/* ---------------- App updates (Android) ---------------- */

// The Android app is not on the Play Store, so it looks for a newer APK on the project's
// GitHub release (version.json, written by the Android workflow) and installs it on request.
// The browser version needs none of this: it refreshes itself through the service worker.

function updateButtonLabel() {
  if (upd.state === 'downloading') return upd.percent >= 0 ? `Downloading… ${upd.percent}%` : 'Downloading…';
  if (upd.state === 'permission') return 'Continue update';
  if (upd.state === 'installing') return 'Opening installer…';
  return 'Update now';
}

function updateCard() {
  if (!UPDATE_STATES.includes(upd.state) || !upd.info) return '';
  const i = upd.info, busy = upd.state === 'downloading' || upd.state === 'installing';
  return `
      <div class="card update-card" id="update-card">
        <div class="row"><div class="emoji">⬆️</div>
          <div class="grow"><div class="title">New version ${esc(i.versionName)} is ready</div>
            ${i.notes ? `<div class="small muted">${esc(i.notes)}</div>` : ''}</div></div>
        <button class="btn" data-update ${busy ? 'disabled' : ''}>${updateButtonLabel()}</button>
        <p class="small muted update-hint">${upd.state === 'permission'
          ? 'Allow <b>Install unknown apps</b> for Expense Manager, then come back here.'
          : 'Your entries and settings stay as they are.'}</p>
      </div>`;
}

function updateSettingsCard() {
  const status = {
    checking: 'Checking…',
    latest: 'You have the latest version.',
    error: esc(upd.message),
  }[upd.state] || (UPDATE_STATES.includes(upd.state) && upd.info ? `Version ${esc(upd.info.versionName)} is available.` : '');
  return `
      <div class="card">
        <div class="row between small"><span class="muted">Installed version</span><span>${esc(upd.current || '…')}</span></div>
        ${status ? `<p class="small ${upd.state === 'error' ? 'bad' : 'muted'}">${status}</p>` : ''}
        <div class="btn-row">${UPDATE_STATES.includes(upd.state)
          ? `<button class="btn" data-update ${upd.state === 'downloading' ? 'disabled' : ''}>${updateButtonLabel()}</button>`
          : `<button class="btn secondary" data-checkupdate ${upd.state === 'checking' ? 'disabled' : ''}>Check for updates</button>`}</div>
        <p class="small muted">The app checks by itself each time you open it. Updating keeps all your data.</p>
      </div>`;
}

async function checkForUpdate(manual = false) {
  if (!updater || upd.state === 'checking' || upd.state === 'downloading') return;
  const before = upd.state;
  upd.state = 'checking'; upd.checkedAt = Date.now();
  if (manual) render();
  try {
    const r = await updater.check();
    upd.current = r.currentName || String(r.currentCode || '');
    upd.info = r;
    upd.state = r.available ? (UPDATE_STATES.includes(before) ? before : 'available') : 'latest';
    if (manual && !r.available) toast('You have the latest version');
  } catch (e) {
    upd.state = 'error';
    upd.message = manual ? 'Could not check for updates. Check your internet connection.' : '';
    if (!manual) upd.state = 'idle';
  }
  render();
}

async function startUpdate() {
  if (!updater || !upd.info || upd.state === 'downloading') return;
  upd.state = 'downloading'; upd.percent = -1;
  render();
  try {
    const r = await updater.install();
    upd.state = r.status === 'permission' ? 'permission' : 'installing';
    // The app reads the release again before downloading, so it may install a newer version than the card said.
    if (r.versionName) upd.info = { ...upd.info, versionCode: r.versionCode, versionName: r.versionName };
  } catch (e) {
    upd.state = 'available';
    alert(e && e.message ? e.message : 'Could not download the update. Please try again.');
    render();
    checkForUpdate(); // a newer release may have come out meanwhile: show what is there now
    return;
  }
  render();
}

if (updater) {
  updater.addListener('progress', ({ percent }) => {
    if (upd.state !== 'downloading') return;
    upd.percent = percent;
    document.querySelectorAll('[data-update]').forEach(b => (b.textContent = updateButtonLabel()));
  });
}

// Back from Android's settings or installer: carry on, or offer the button again.
function onAppResume() {
  if (!updater) return;
  if (upd.state === 'permission') { startUpdate(); return; }
  if (upd.state === 'installing') { upd.state = 'available'; render(); return; }
  // Releases can come minutes apart, so look again whenever the app comes back after a short while.
  if (Date.now() - upd.checkedAt > 10 * 60 * 1000) checkForUpdate();
}

/* ---------------- Sheets ---------------- */

// A sheet opened from another sheet (an entry opened from a spending list) sets sheetParent,
// so closing it brings the list back instead of closing everything.
let sheetParent = null;
let sheetOpener = null; // what had the focus before a sheet opened
// An open sheet owns one browser history entry, so the phone's back gesture closes it instead of leaving the app.
let ownBackPending = false;
// Something was typed in the open sheet, so leaving it by a tap outside or the back gesture asks first.
let sheetTyped = false;
// Draws the open list or detail sheet again after an undo; null on forms, which keep what was typed.
let openedDetail = null;
function redrawOpenSheet() { if (openedDetail && !$('#sheet').hidden) openedDetail(); }
/** Fixed top of a sheet: its title (HTML, so escape names with esc) and one ✕. */
const sheetHead = (title, extra = '') => `<div class="sheet-head"><h3>${title}</h3>${extra}<button type="button" class="sheet-x" data-close aria-label="Close">${ICON.close}</button></div>`;
function openSheet(html, onMount) {
  const s = $('#sheet');
  if (s.hidden) sheetOpener = document.activeElement;
  sheetTyped = false; openedDetail = null;
  if (!(history.state && history.state.sheet)) history.pushState({ sheet: true }, '');
  s.onclick = null; s.onsubmit = null; s.oninput = null;
  s.innerHTML = html;
  s.hidden = false; $('#sheet-backdrop').hidden = false;
  s.scrollTop = 0;
  document.body.style.overflow = 'hidden';
  onMount && onMount(s);
  tapRowsAsButtons(s);
  // Screen readers hear its title, and the keyboard stays inside it.
  s.setAttribute('aria-label', s.querySelector('h3')?.textContent || 'Form');
  setBehindSheet(true);
  if (!s.contains(document.activeElement)) s.focus({ preventScroll: true });
}
const setBehindSheet = on => { for (const x of document.querySelectorAll('.topbar, #view, #fab, .tabs')) x.inert = on; };
function closeSheet(fromBack = false) {
  $('#sheet').hidden = true; $('#sheet-backdrop').hidden = true;
  $('#sheet').innerHTML = '';
  document.body.style.overflow = '';
  const parent = sheetParent;
  sheetParent = null;
  if (parent) parent();
  if (!$('#sheet').hidden) return; // back on the sheet it was opened from, unless that is gone
  setBehindSheet(false);
  if (sheetOpener && sheetOpener.isConnected) sheetOpener.focus({ preventScroll: true });
  sheetOpener = null;
  if (!fromBack && history.state && history.state.sheet) { ownBackPending = true; history.back(); }
}
/** Closes the sheet for the person, asking first when that would lose what they typed. */
function askCloseSheet(fromBack = false) {
  if (sheetTyped && !confirm('Leave without saving? What you typed will be lost.')) {
    if (fromBack) history.pushState({ sheet: true }, '');
    return;
  }
  closeSheet(fromBack);
}
window.addEventListener('popstate', () => {
  if (ownBackPending) {
    // Our own history.back() after closing a sheet or settings page in code. If another opened meanwhile, give it an entry.
    ownBackPending = false;
    if ((ui.settingsPage || ui.search) && !(history.state && history.state.page)) history.pushState({ page: true }, '');
    if (!$('#sheet').hidden) history.pushState({ sheet: true }, '');
  } else if (!$('#sheet').hidden) askCloseSheet(true);
  else if (ui.settingsPage) { if (mayLeavePage()) { pageTyped = false; leaveSettingsPage(); } else history.pushState({ page: true }, ''); }
  else if (ui.search) { ui.search = null; render(); window.scrollTo(0, 0); }
});

/* ----- Spending list behind a category, payment method or account ----- */

const SPEND_BY = {
  cat: { match: (e, k) => String(e.categoryId ?? '') === k, title: k => { const c = catById(k); return `${c.emoji} ${c.name}`; } },
  method: { match: (e, k) => (e.method || 'other') === k, title: k => METHOD_LABEL[k] || k },
  acc: { match: (e, k) => String(e.accountId ?? '') === k, title: k => { const a = accById(k); return `${a.emoji} ${a.name}`; } },
};
/** q = { by: 'cat' | 'method' | 'acc', key, kind: 'week' | 'month' | 'year', anchor: Date, scroll } */
function spendDetail(q) {
  const by = SPEND_BY[q.by]; if (!by) return;
  const r = periodRange(q.kind, q.anchor);
  const all = db.entries.filter(e => e.type === 'expense' && inRange(e, r));
  const items = sortNewest(all.filter(e => by.match(e, q.key)));
  const total = sum(items), spent = sum(all);
  const share = spent > 0 ? Math.round((total / spent) * 100) : 0;
  // The title names what was tapped, so a row leaves that out and gives the date instead of a heading for every day.
  const row = e => {
    const note = (e.note || '').trim(), cat = catById(e.categoryId), byCat = q.by === 'cat';
    const sub = [prettyDate(e.date).replace(/,| \d{4}$/g, ''), !byCat && note && cat.name, q.by !== 'acc' && accById(e.accountId).name].filter(Boolean).join(' · ');
    return `<li class="tap" data-edit="${esc(e.id)}">${byCat ? '' : `<div class="emoji">${esc(cat.emoji)}</div>`}
      <div class="grow"><div class="entry-name">${esc(note || cat.name)}</div><div class="small muted">${esc(sub)}</div></div><span class="amt">−${money(e.amount)}</span></li>`;
  };
  let months = '';
  if (q.kind === 'year' && items.length) {
    const vals = MONTHS.map((_, m) => sum(items.filter(e => inRange(e, { start: new Date(r.start.getFullYear(), m, 1), end: new Date(r.start.getFullYear(), m + 1, 1) }))));
    const max = Math.max(...vals);
    months = `<div class="small muted" style="margin-top:12px">By month</div>
      <div class="chart" style="height:80px">${vals.map((v, m) => `<div class="col" title="${esc(MONTHS[m] + ': ' + money(v))}"><div class="b ${v ? '' : 'zero'}" style="height:${max ? (v / max) * 100 : 0}%"></div></div>`).join('')}</div>
      <div class="chart-labels">${MONTHS.map(m => `<span>${esc(m[0])}</span>`).join('')}</div>`;
  }
  openSheet(`
    ${sheetHead(esc(by.title(q.key)))}
    <div class="small muted">${esc(r.label)}</div>
    <div class="stats" style="margin-top:12px">
      ${stat('Spent', money(total), `<div class="small muted">${share}% of spending · ${items.length} ${items.length === 1 ? 'entry' : 'entries'}</div>`, 'big solo')}
    </div>
    ${months}
    ${items.length ? `<ul class="list" style="margin-top:8px">${items.map(row).join('')}</ul>`
      : '<div class="empty">No expenses here any more.</div>'}`, s => {
    if (q.scroll) s.scrollTop = q.scroll;
    openedDetail = () => spendDetail({ ...q, scroll: s.scrollTop });
    s.onclick = ev => {
      const b = ev.target.closest('button,[data-edit]'); if (!b) return;
      if (b.dataset.edit) {
        const e = db.entries.find(x => x.id === b.dataset.edit); if (!e) return;
        sheetParent = () => spendDetail({ ...q, scroll: s.scrollTop });
        entryForm(e);
      } else if ('close' in b.dataset) closeSheet();
    };
  });
}
/** A setting on one line of a form; `open` is the key of the row whose choices are showing. */
const formRow = (open, key, label, value, choices) => `<button type="button" class="form-row" data-open="${key}" aria-expanded="${open === key}"><span class="l">${label}</span><span class="grow title">${value}</span><span class="chev muted">${ICON.chevron}</span></button>
    ${open === key ? `<div class="form-choices">${choices}</div>` : ''}`;
const dateText = d => (d === today() ? 'Today' : d === isoDate(addDays(new Date(), -1)) ? 'Yesterday' : isValidDate(d) ? prettyDate(d) : 'Choose a date');
/** A date on one line of a form. Its words are kept up to date by the listeners on #sheet. */
const dateRow = (id, value) => `<label class="form-row"><span class="l">Date</span><span class="grow title" data-datetext>${esc(dateText(value))}</span><span class="chev muted">${ICON.chevron}</span><input type="date" id="${id}" value="${esc(value)}" aria-label="Date"></label>`;
const chipRow = (field, items, selected) => `<div class="chips">${items.map(x => `<button type="button" class="chip ${x.id === selected ? 'active' : ''}" data-set="${field}" data-v="${esc(x.id)}">${x.emoji ? esc(x.emoji) + ' ' : ''}${esc(x.name)}</button>`).join('')}</div>`;

/* ----- Add / edit an entry ----- */

function defaultAccountId() {
  const open = openAccounts();
  if (open.some(a => a.id === db.settings.lastAccount)) return db.settings.lastAccount;
  return (open.find(a => a.kind === 'bank' && !isCard(a)) || open[0] || db.accounts[0]).id;
}
/* The form asks first what happened: money spent, received or moved. Nothing that decides where an
   amount is counted is guessed: a category, and what was received or moved, must be picked. */
const ENTRY_MODES = {
  spent: { name: 'Spent', actions: ['pos', 'online', 'sendpay', 'spend'] },
  received: { name: 'Received', ask: 'What did you receive?', missing: 'Choose what you received', actions: ['salary', 'received', 'otherin', 'found', 'repay', 'borrow', 'cpayout', 'divest'] },
  moved: { name: 'Moved', ask: 'Where did it go? Not counted as spending.', missing: 'Choose where the money went', actions: ['atm', 'move', 'cpay', 'invest', 'lend', 'payback'] },
};
const ENTRY_HINT = {
  atm: 'Added to your cash', move: 'Between your own accounts', lend: 'You expect it back',
  borrow: 'You pay it back, not income', payback: 'Money you had borrowed',
  repay: 'Lowers what they owe you, not income', cpayout: 'Your own money back, not income', divest: 'Your own money back, not income',
};
const modeOf = actionId => Object.keys(ENTRY_MODES).find(m => ENTRY_MODES[m].actions.includes(actionId));
const fitsAccount = (a, acc) => (isCard(acc) ? CARD_ACTIONS.includes(a.id) : !a.kinds || a.kinds.includes(acc.kind));
/** What an entry was recorded as. Entries from old backups may not say, so it is worked out from their type. */
function actionOf(e) {
  const same = ACTIONS.filter(a => a.type === e.type), acc = accById(e.accountId);
  return same.find(a => a.id === e.action) || same.find(a => fitsAccount(a, acc) && (a.method || a.source) === (e.method || e.source))
    || same.find(a => fitsAccount(a, acc)) || same[0];
}
/** Categories with the most used of the last 90 days first. */
function categoriesByUse() {
  const from = isoDate(addDays(new Date(), -90)), uses = new Map();
  for (const e of db.entries) if (e.type === 'expense' && e.date >= from) uses.set(e.categoryId, (uses.get(e.categoryId) || 0) + 1);
  return [...db.categories].sort((a, b) => (uses.get(b.id) || 0) - (uses.get(a.id) || 0));
}
const CATS_SHOWN = 7;

function entryForm(existing, preset = {}) {
  if (existing && existing.type === 'writeoff') return writeoffEdit(existing);
  if (existing && existing.type === 'forgiven') return forgivenEdit(existing);
  const st = existing ? { ...existing, action: actionOf(existing).id, amount: withCommas(String(existing.amount)) }
    : { accountId: defaultAccountId(), action: null, amount: '', date: today(), note: '', ...preset };
  if (!st.accountId) st.accountId = defaultAccountId(); // one from before the app has none
  st.amount = withCommas(String(st.amount));
  const leaveCard = () => { // a card can only buy things and give cash
    if (isCard(accById(st.accountId))) st.accountId = (moneyAccounts().find(a => !a.closed && a.kind === 'bank') || moneyAccounts().find(a => !a.closed) || accById(st.accountId)).id;
  };
  if (!existing && st.action && !fitsAccount(actionById(st.action), accById(st.accountId))) leaveCard();
  st.mode = modeOf(st.action) || 'spent';
  st.open = null; // the row whose choices are showing: 'account' or 'method'
  const payTo = db.people.filter(p => owedPeople().includes(p) || (existing && existing.personId === p.id));
  const cats = categoriesByUse();
  if (st.categoryId && cats.findIndex(c => c.id === st.categoryId) >= CATS_SHOWN) cats.unshift(...cats.splice(cats.findIndex(c => c.id === st.categoryId), 1));
  const usable = list => list.filter(a => !a.closed || a.id === st.accountId || a.id === st.toAccountId);

  /** Keeps the choices possible for the account and picks what has only one answer. */
  const settleChoices = () => {
    const acc = accById(st.accountId), fits = id => id && fitsAccount(actionById(id), acc);
    if (st.mode === 'spent') { if (!fits(st.action) || modeOf(st.action) !== 'spent') st.action = acc.kind === 'cash' ? 'spend' : 'pos'; }
    else if (st.action && !fits(st.action)) st.action = { otherin: 'found', received: 'found', found: 'otherin' }[st.action] || null;
    const need = st.action && actionById(st.action).needs;
    const only = (key, items) => { if (!items.some(x => x.id === st[key])) st[key] = items.length === 1 ? items[0].id : null; };
    if (need === 'cashAccount') only('toAccountId', usable(db.accounts).filter(a => a.kind === 'cash' && a.id !== st.accountId));
    if (need === 'toAccount') only('toAccountId', usable(db.accounts).filter(a => a.id !== st.accountId));
    if (need === 'committee') only('committeeId', db.committees);
    if (need === 'investment') only('investmentId', db.investments);
    if (need === 'person' && !st.newPerson) only('personId', st.action === 'payback' ? payTo : db.people);
  };

  /** The choices that belong to the picked action, shown right under it. */
  const targetHtml = () => {
    const need = actionById(st.action).needs, others = usable(db.accounts).filter(a => a.id !== st.accountId);
    const pick = (label, key, items, none) => (items.length ? `<div class="field"><label>${label}</label>${chipRow(key, items, st[key])}</div>` : `<p class="hint bad">${none}</p>`);
    if (need === 'cashAccount') { const cash = others.filter(a => a.kind === 'cash'); return cash.length === 1 ? '' : pick('Cash goes to', 'toAccountId', cash, 'Add a cash account in Settings first.'); }
    if (need === 'toAccount') return pick('To account', 'toAccountId', others, 'Add another account in Settings first.');
    if (need === 'committee') return pick('Which committee?', 'committeeId', db.committees, 'Create the committee first on the Savings tab.');
    if (need === 'investment') return pick('Which investment?', 'investmentId', db.investments, 'Create the investment first on the Savings tab.');
    if (need !== 'person') return '';
    const people = db.people.map(p => ({ id: p.id, name: p.name }));
    if (st.action === 'repay') return pick('Who returned it?', 'personId', people, 'You have not lent money to anyone yet.');
    if (st.action === 'payback') return pick('Who do you pay back?', 'personId', payTo.map(p => ({ id: p.id, name: p.name })), 'You do not owe anyone money.');
    const typing = st.newPerson || !people.length;
    return `<div class="field"><label>${st.action === 'borrow' ? 'Who did you borrow from?' : 'Who did you lend to?'}</label>${people.length ? chipRow('personId', people, typing ? null : st.personId) : ''}
      ${typing ? `<input id="f-newperson" placeholder="Name of the person" aria-label="Name of the person" maxlength="40" value="${esc(st.newPersonName || '')}" style="margin-top:8px">`
        : '<button type="button" class="chip" data-newperson style="margin-top:8px">+ Someone new</button>'}</div>${st.action === 'borrow' ? payByField(st) : ''}`;
  };

  const categoryHtml = () => {
    const shown = st.allCats || cats.length <= CATS_SHOWN + 1 ? cats : cats.slice(0, CATS_SHOWN);
    return `<div class="form-label" id="f-cats">What was it for?</div><div class="cat-grid" role="group" aria-labelledby="f-cats">${shown.map(c =>
      `<button type="button" class="cat-tile" data-set="categoryId" data-v="${esc(c.id)}" aria-pressed="${c.id === st.categoryId}"><b aria-hidden="true">${esc(c.emoji)}</b><span>${esc(c.name)}</span></button>`).join('')}
      ${shown.length < cats.length ? '<button type="button" class="cat-tile" data-allcats><b aria-hidden="true">⋯</b><span>More</span></button>' : ''}</div>`;
  };
  const actionHtml = acc => {
    // An ATM withdrawal is offered for cash too: picking it switches to a bank account.
    const offered = ENTRY_MODES[st.mode].actions.map(actionById).filter(a => fitsAccount(a, acc) || (a.id === 'atm' && !existing && openAccounts().some(x => x.kind === 'bank')));
    return `<div class="form-label">${ENTRY_MODES[st.mode].ask}</div><ul class="list pick-list">${offered.map(a => {
      const on = a.id === st.action;
      return `<li><button type="button" class="pick-row" data-set="action" data-v="${a.id}" aria-pressed="${on}"><span class="emoji" aria-hidden="true">${a.emoji}</span>
        <span class="grow"><span>${esc(a.label)}</span>${ENTRY_HINT[a.id] ? `<span class="small muted">${ENTRY_HINT[a.id]}</span>` : ''}</span><i class="tick" aria-hidden="true">${on ? '✓' : ''}</i></button>
        ${on ? targetHtml() : ''}</li>`;
    }).join('')}</ul>`;
  };
  const budgetText = () => (st.mode === 'spent' ? budgetNote(st) : '');
  const showBudgetNote = s => { s.querySelector('#f-budget').innerHTML = budgetText(); };

  const draw = s => {
    settleChoices();
    const acc = accById(st.accountId), act = st.action && actionById(st.action), top = s.scrollTop;
    const button = existing ? 'Save changes' : act?.type === 'expense' ? 'Add expense' : act?.type === 'income' ? 'Add income' : act?.id === 'atm' ? 'Add ATM withdrawal' : 'Add entry';
    const methods = ENTRY_MODES.spent.actions.map(actionById).filter(a => fitsAccount(a, acc)).map(a => ({ id: a.id, name: METHOD_LABEL[a.method] }));
    s.innerHTML = `
      <form autocomplete="off">
      ${sheetHead(existing ? 'Edit entry' : 'New entry')}
      <div class="seg">${Object.entries(ENTRY_MODES).map(([id, m]) => `<button type="button" data-set="mode" data-v="${id}" class="${st.mode === id ? 'active' : ''}" aria-pressed="${st.mode === id}">${m.name}</button>`).join('')}</div>
      <label class="big-amount"><span>Rs</span><input id="f-amount" data-money inputmode="decimal" placeholder="0" value="${esc(st.amount)}" aria-label="Amount in PKR"></label>
      ${st.mode === 'spent' ? categoryHtml() : actionHtml(acc)}
      <div id="f-budget" aria-live="polite">${budgetText()}</div>
      <div class="form-rows">
        ${formRow(st.open, 'account', st.mode === 'received' ? 'Into' : 'From', `${esc(acc.emoji || '')} ${esc(acc.name)}`, chipRow('accountId', usable(db.accounts).filter(a => !isCard(a) || st.mode === 'spent' || st.action === 'atm'), st.accountId))}
        ${st.mode === 'spent' && methods.length > 1 ? formRow(st.open, 'method', 'Paid by', esc(METHOD_LABEL[act.method]), chipRow('action', methods, st.action)) : ''}
        ${dateRow('f-date', st.date)}
        <div class="form-row before-row" id="f-before" hidden></div>
        <label class="form-row"><span class="l">Note</span><input id="f-note" class="grow" value="${esc(st.note)}" placeholder="Optional, e.g. Imtiaz" maxlength="120"></label>
      </div>
      ${existing ? '<button type="button" class="btn danger" data-del style="margin-top:14px">Delete entry</button>' : ''}
      <div class="sheet-foot"><button class="btn" type="submit">${button}</button></div>
      </form>`;
    showBefore(s);
    s.scrollTop = top;
  };
  const before = () => beforeChoice(st, st.action && actionById(st.action).type, existing);
  /** Shows the switch of before.js when the date asks for it. In place, so a date being typed keeps the focus. */
  const showBefore = s => {
    const b = before(), el = s.querySelector('#f-before'), html = beforeSwitch(b), account = s.querySelector('[data-open="account"]');
    if (el.dataset.now === String(b.can && b.on) && el.hidden === !b.can) return;
    el.dataset.now = String(b.can && b.on); el.hidden = !b.can; el.innerHTML = html;
    account.hidden = b.on;
    if (b.on && st.open === 'account') { st.open = null; s.querySelector('.form-choices')?.remove(); account.setAttribute('aria-expanded', 'false'); }
  };

  const capture = s => {
    st.amount = s.querySelector('#f-amount')?.value ?? st.amount;
    st.date = s.querySelector('#f-date')?.value || st.date;
    st.note = s.querySelector('#f-note')?.value ?? st.note;
    const by = s.querySelector('#f-payby'); if (by) st.payBy = by.value;
    const np = s.querySelector('#f-newperson'); if (np) st.newPersonName = np.value;
  };

  openSheet('', s => {
    draw(s);
    if (!existing) setTimeout(() => s.querySelector('#f-amount')?.focus(), 50);
    s.oninput = ev => { capture(s); showBudgetNote(s); showBefore(s); };
    s.onclick = ev => {
      const b = ev.target.closest('button');
      if (!b) return;
      const { set, v, open } = b.dataset;
      if (set) {
        capture(s);
        if (set === 'mode' && v !== st.mode) { st.action = null; if (v !== 'spent') leaveCard(); }
        st[set] = v; st.open = null;
        if (set === 'personId') st.newPerson = false;
        if (set === 'action' && !fitsAccount(actionById(v), accById(st.accountId))) st.accountId = openAccounts().find(a => fitsAccount(actionById(v), a)).id;
        draw(s);
        s.querySelector(`[data-set="${set}"][data-v="${CSS.escape(v)}"]`)?.focus({ preventScroll: true });
      } else if (open) { capture(s); st.open = st.open === open ? null : open; draw(s); s.querySelector(`[data-open="${open}"]`).focus({ preventScroll: true }); s.querySelector('.form-choices')?.scrollIntoView({ block: 'nearest' }); }
      else if ('before' in b.dataset) { capture(s); st.before = !before().on; showBefore(s); s.querySelector('[data-before]').focus({ preventScroll: true }); }
      else if ('allcats' in b.dataset) { capture(s); st.allCats = true; draw(s); }
      else if ('newperson' in b.dataset) { capture(s); st.newPerson = true; draw(s); s.querySelector('#f-newperson')?.focus(); }
      else if ('del' in b.dataset) {
        if (confirm(`Delete this entry? ${CAN_RESTORE}`)) {
          moveToTrash('entry', existing); undoSettled(existing); persist(); closeSheet(); render();
          toast('Moved to Recently deleted', () => { const t = db.trash.find(x => x.kind === 'entry' && x.item.id === existing.id); if (t && restoreFromTrash(t)) { persist(); return 'Entry restored'; } });
        }
      } else if ('close' in b.dataset) askCloseSheet();
    };
    s.onsubmit = ev => {
      ev.preventDefault();
      capture(s);
      const act = st.action && actionById(st.action);
      const amount = parseAmount(st.amount);
      if (!amount) { toast(String(st.amount).trim() ? 'Enter a valid amount: digits only, up to Rs 1 trillion' : 'Enter an amount'); s.querySelector('#f-amount').focus(); return; }
      if (!act) { toast(ENTRY_MODES[st.mode].missing); return; }
      if (st.date && !isValidDate(st.date)) { toast('Check the date'); return; }
      const rec = {
        id: existing?.id || uid(), type: act.type, action: act.id, amount, date: st.date || today(),
        note: (st.note || '').trim(), accountId: st.accountId,
        createdAt: existing?.createdAt || new Date().toISOString(), origin: existing?.origin || 'manual',
      };
      if (existing?.ref) rec.ref = existing.ref;
      if (existing?.recurringId) { rec.recurringId = existing.recurringId; rec.recurringDue = existing.recurringDue; }
      if (act.id === 'borrow' && isValidDate(st.payBy)) rec.payBy = st.payBy;
      if (act.type === 'expense' && st.zakatFor) rec.zakatFor = st.zakatFor;
      const old = before();
      if (old.on) { rec.before = true; delete rec.accountId; } else if (old.can && st.before === false) rec.before = false;
      if (act.source) rec.source = act.source;
      if (act.method) rec.method = act.method;
      if (act.needs === 'category') {
        if (!st.categoryId) { toast('Choose what it was for'); s.querySelector('#f-cats').scrollIntoView({ block: 'center' }); return; }
        rec.categoryId = st.categoryId;
      }
      if (act.needs === 'cashAccount' || act.needs === 'toAccount') {
        if (!st.toAccountId || st.toAccountId === st.accountId) { toast('Choose the account the money goes to'); return; }
        rec.toAccountId = st.toAccountId;
      }
      if (act.needs === 'committee') { if (!st.committeeId) { toast(db.committees.length ? 'Choose the committee' : 'Create the committee first'); return; } rec.committeeId = st.committeeId; }
      if (act.needs === 'investment') { if (!st.investmentId) { toast(db.investments.length ? 'Choose the investment' : 'Create the investment first'); return; } rec.investmentId = st.investmentId; }
      let newPerson = null;
      if (act.needs === 'person') {
        if (['lend', 'borrow'].includes(act.id) && (st.newPerson || !db.people.length)) {
          const name = (st.newPersonName || '').trim();
          if (!name) { toast("Enter the person's name"); return; }
          let p = db.people.find(x => x.name.toLowerCase() === name.toLowerCase());
          if (!p) { p = newPerson = { id: uid(), name }; db.people.push(p); }
          rec.personId = p.id;
        } else rec.personId = st.personId;
        if (!rec.personId) { toast('Choose a person'); return; }
      }
      if (existing) db.entries = db.entries.map(x => (x.id === existing.id ? rec : x));
      else db.entries.push(rec);
      ui.historyDays[rec.date] = true; // so History shows what was just saved
      if (!old.on) db.settings.lastAccount = st.accountId;
      persist(); closeSheet(); render();
      if (existing) { toast('Saved'); return; }
      toast(`${act.label}: ${money(amount)}${old.on ? '. Balances stay the same' : ''}`, () => {
        db.entries = db.entries.filter(x => x.id !== rec.id);
        if (newPerson && !db.entries.some(x => x.personId === newPerson.id)) db.people = db.people.filter(x => x.id !== newPerson.id);
        persist(); return 'Entry removed';
      });
    };
  });
}

function writeoffEdit(e) {
  openSheet(`
    <h3>Written-off loan</h3>
    <p>${esc(personById(e.personId).name)} · ${money(e.amount)} · ${esc(prettyDate(e.date))}</p>
    <p class="hint">Deleting this puts the amount back into what they owe you.</p>
    <div class="btn-row"><button class="btn danger" data-del>Delete</button><button class="btn secondary" data-close>Close</button></div>`, s => {
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if ('close' in b.dataset) closeSheet();
      else if ('del' in b.dataset && confirm(`Delete this write-off? ${CAN_RESTORE}`)) { moveToTrash('entry', e); persist(); closeSheet(); render(); toast('Moved to Recently deleted'); }
    };
  });
}

/* ----- First-run setup: real bank accounts and cash ----- */

function setupForm(firstRun) {
  const rows = moneyAccounts().filter(a => !a.closed).map(a => ({ id: a.id, name: a.name, kind: a.kind, opening: a.opening || '' }));
  if (!rows.some(r => r.kind === 'bank')) rows.unshift({ name: '', kind: 'bank', opening: '' });
  let date = db.settings.openingDate || today();
  // The boxes hold the balance of the day tracking started, so they are named after that day.
  const balanceLabel = () => (date === today() ? 'Balance today' : isValidDate(date) ? `On ${fullDate(date)}` : 'Starting balance');
  const draw = s => {
    s.innerHTML = `
      ${firstRun ? '<h3>Welcome! Add your accounts</h3>' : sheetHead('Starting balances')}
      <p class="hint" style="margin-top:0">${firstRun ? 'Add each real bank account with the balance it has today, and the cash you have in hand. Every entry after this keeps these balances up to date.'
    : "What each account held on the day you started tracking. Today's balance is worked out from your entries."}</p>
      <form autocomplete="off">
        ${rows.map((r, i) => `
          <div class="row" style="align-items:flex-end">
            <div class="field grow"><label>${r.kind === 'cash' ? '💵 Cash' : '🏦 Bank account ' + (rows.slice(0, i + 1).filter(x => x.kind === 'bank').length)}</label>
              <input data-i="${i}" data-k="name" value="${esc(r.name)}" placeholder="${r.kind === 'cash' ? 'CASH' : 'e.g. Bank Alfalah'}" maxlength="30"></div>
            <div class="field" style="width:38%"><label data-asof for="s-open-${i}">${balanceLabel()}</label><input id="s-open-${i}" data-i="${i}" data-k="opening" data-money inputmode="decimal" placeholder="Rs 0" value="${esc(withCommas(String(r.opening)))}"></div>
            ${r.kind === 'bank' && !r.id && rows.filter(x => x.kind === 'bank').length > 1 ? `<button type="button" class="btn small danger" data-rm="${i}" style="margin-bottom:12px" aria-label="Remove">✕</button>` : ''}
          </div>`).join('')}
        <button type="button" class="btn secondary" data-addbank style="margin-bottom:12px">+ Add another bank account</button>
        <div class="field"><label for="s-date">${firstRun ? 'Balances are as of' : 'Started tracking on'}</label><input type="date" id="s-date" value="${esc(date)}"></div>
        ${firstRun ? '<button class="btn" type="submit">Save</button><div class="btn-row"><button type="button" class="btn secondary" data-close>Skip for now</button></div>'
    : '<div class="sheet-foot"><button class="btn" type="submit">Save</button></div>'}
      </form>`;
  };
  const capture = s => {
    s.querySelectorAll('[data-i]').forEach(inp => { rows[+inp.dataset.i][inp.dataset.k] = inp.value; });
    date = s.querySelector('#s-date')?.value || date;
  };
  openSheet('', s => {
    draw(s);
    s.oninput = ev => { if (ev.target.id === 's-date') { capture(s); s.querySelectorAll('[data-asof]').forEach(l => { l.textContent = balanceLabel(); }); } };
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if ('addbank' in b.dataset) { capture(s); const at = rows.findIndex(r => r.kind === 'cash'); rows.splice(at < 0 ? rows.length : at, 0, { name: '', kind: 'bank', opening: '' }); draw(s); }
      else if (b.dataset.rm) { capture(s); rows.splice(+b.dataset.rm, 1); draw(s); }
      else if ('close' in b.dataset) { if (!firstRun) { askCloseSheet(); return; } db.settings.setupDone = true; persist(); closeSheet(); render(); }
    };
    s.onsubmit = ev => {
      ev.preventDefault();
      capture(s);
      const keep = rows.filter(r => r.id || String(r.name).trim() || String(r.opening).trim());
      for (const r of keep) {
        r.opening = parseSigned(r.opening);
        if (r.opening === null) { toast('Check the balances'); return; }
        r.name = String(r.name).trim() || (r.kind === 'cash' ? 'CASH' : '');
        if (!r.name) { toast('Give each bank account a name'); return; }
      }
      for (const r of keep) {
        const a = r.id && db.accounts.find(x => x.id === r.id);
        if (a) Object.assign(a, { name: r.name, opening: r.opening });
        else db.accounts.push({ id: uid(), name: r.name, kind: r.kind, emoji: r.kind === 'cash' ? '💵' : '🏦', opening: r.opening });
      }
      sortAccounts();
      if (!isValidDate(date)) { toast('Check the date'); return; }
      Object.assign(db.settings, { openingDate: date, setupDone: true });
      persist(); closeSheet(); render(); toast('Accounts saved');
    };
  });
}

/* ----- Account, category, committee, investment, person sheets ----- */

function accountForm(existing) {
  if (isCard(existing)) { cardForm(existing); return; }
  const used = existing ? db.entries.some(e => e.accountId === existing.id || e.toAccountId === existing.id) : false;
  let kind = existing?.kind || 'bank';
  openSheet(`
    <form autocomplete="off">
      ${sheetHead(existing ? 'Edit account' : 'New account')}
      <div class="seg" style="margin-bottom:12px">
        <button type="button" data-kind="bank" class="${kind === 'bank' ? 'active' : ''}" ${used ? 'disabled' : ''}>🏦 Bank</button>
        <button type="button" data-kind="cash" class="${kind === 'cash' ? 'active' : ''}" ${used ? 'disabled' : ''}>💵 Cash</button>
        ${existing ? '' : '<button type="button" data-newcard>💳 Credit card</button>'}
      </div>
      <div class="row">
        <div class="field" style="width:80px"><label for="a-emoji">Icon</label><input id="a-emoji" maxlength="4" value="${esc(existing?.emoji || '🏦')}" style="text-align:center"></div>
        <div class="field grow"><label for="a-name">Name</label><input id="a-name" required maxlength="30" value="${esc(existing?.name)}" placeholder="e.g. Allied Bank"></div>
      </div>
      <div class="field"><label for="a-open">Starting balance</label><input id="a-open" data-money inputmode="decimal" placeholder="Rs 0" value="${esc(withCommas(String(existing?.opening || '')))}"></div>
      <div class="field"><label for="a-num">Last 4 digits of account (optional)</label><input id="a-num" inputmode="numeric" maxlength="4" value="${esc(existing?.number || '')}" placeholder="Helps match bank SMS later"></div>
      ${existing ? `<label class="check"><input type="checkbox" id="a-closed" ${existing.closed ? 'checked' : ''}> Account is closed (hide it when adding entries)</label>` : ''}
      ${used ? '<p class="small muted">This account has entries, so it can be closed but not deleted.</p>' : ''}
      ${existing && !used ? '<button type="button" class="btn danger" data-delacct>Delete account</button>' : ''}
      <div class="sheet-foot"><button class="btn" type="submit">${existing ? 'Save' : 'Add account'}</button></div>
    </form>`, s => {
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if ('newcard' in b.dataset) cardForm();
      else if (b.dataset.kind) { kind = b.dataset.kind; s.querySelectorAll('[data-kind]').forEach(x => x.classList.toggle('active', x.dataset.kind === kind)); const em = s.querySelector('#a-emoji'); if (['🏦', '💵'].includes(em.value)) em.value = kind === 'cash' ? '💵' : '🏦'; }
      else if ('close' in b.dataset) askCloseSheet();
      else if ('delacct' in b.dataset) {
        if (moneyAccounts().length <= 1) { toast('Keep at least one account'); return; }
        if (!confirm(`Delete "${existing.name}"? ${CAN_RESTORE}`)) return;
        moveToTrash('account', existing);
        persist(); closeSheet(); render(); toast('Moved to Recently deleted');
      }
    };
    s.onsubmit = ev => {
      ev.preventDefault();
      const name = s.querySelector('#a-name').value.trim();
      if (!name) return;
      const opening = parseSigned(s.querySelector('#a-open').value);
      if (opening === null) { toast('Check the starting balance'); return; }
      const rec = { name, kind, opening, emoji: s.querySelector('#a-emoji').value.trim() || (kind === 'cash' ? '💵' : '🏦'), number: s.querySelector('#a-num').value.trim() };
      if (existing) Object.assign(existing, rec, { closed: s.querySelector('#a-closed').checked });
      else db.accounts.push({ id: uid(), ...rec });
      persist(); closeSheet(); render(); toast('Saved');
    };
  });
}

const gradientOf = t => { const c = themeColors(t); return `--from:${c.from};--to:${c.to}`; };

/** Theme picker: each tap is applied and saved at once, so the banner above it is the preview. */
function themePage() {
  const tile = (attr, on, label, t) => `<button type="button" class="theme-tile" ${attr} aria-pressed="${on}"><span class="pat" data-pat="${t.pattern}" style="${gradientOf(t)}"></span>${label}</button>`;
  const colorRow = (key, label, t) => `<div class="field"><label>${label}</label><div class="chips">${THEME_COLORS.map(([hex, name]) =>
    `<button type="button" class="chip swatch ${t[key] === hex ? 'active' : ''}" data-${key}="${hex}" style="background:${hex}" aria-label="${label}: ${name}" aria-pressed="${t[key] === hex}"></button>`).join('')}</div></div>`;
  const t = currentTheme();
  const own = { ...OWN_COLORS, ...t, id: 'custom' };
  return `<div class="card">
      <div class="theme-label">Colours</div>
      <div class="theme-grid">${THEMES.map(x => tile(`data-pick="${x.id}"`, t.id === x.id, x.name, { id: x.id, pattern: 'none' })).join('')}
        ${tile('data-pick="custom"', t.id === 'custom', 'My own', { ...own, pattern: 'none' })}</div>
      ${t.id === 'custom' ? colorRow('from', 'First colour', t) + colorRow('to', 'Second colour', t) : ''}
      <div class="theme-label">Pattern</div>
      <div class="theme-grid">${PATTERNS.map(([id, name]) => tile(`data-pattern="${id}"`, t.pattern === id, name, { ...t, pattern: id })).join('')}</div>
      <p class="small muted" style="margin:0">Each choice is saved as you tap it.</p>
    </div>`;
}
function mountThemePage(el) {
  el.onclick = ev => {
    const b = ev.target.closest('button'); if (!b) return;
    const t = { ...currentTheme() }, { pick, pattern, from, to } = b.dataset;
    if (pick) t.id = pick;
    if (pick === 'custom' && !t.from) Object.assign(t, OWN_COLORS);
    if (pattern) t.pattern = pattern;
    if (from) t.from = from;
    if (to) t.to = to;
    db.settings.theme = t;
    const saved = persist(), attr = Object.keys(b.dataset)[0], value = b.dataset[attr];
    applyTheme(); render();
    $(`#view [data-${attr}="${value}"]`)?.focus({ preventScroll: true });
    if (!saved) toast('Could not save: phone storage is full');
  };
}

function categoryForm(existing) {
  let color = existing?.color || PALETTE[db.categories.length % PALETTE.length];
  const used = existing ? db.entries.filter(e => e.type === 'expense' && e.categoryId === existing.id).length : 0;
  openSheet(`
    <form>
      ${sheetHead(existing ? 'Edit category' : 'New category')}
      <div class="row">
        <div class="field" style="width:80px"><label for="c-emoji">Icon</label><input id="c-emoji" maxlength="4" value="${esc(existing?.emoji || '🏷️')}" style="text-align:center"></div>
        <div class="field grow"><label for="c-name">Name</label><input id="c-name" required maxlength="40" value="${esc(existing?.name)}" placeholder="e.g. Kids"></div>
      </div>
      <div class="field"><label>Pick an icon <span class="muted small" id="c-icon-name"></span></label>
        <div class="icon-picker">${CATEGORY_ICONS.map(g => `<div class="icon-group">${esc(g.group)}</div><div class="icon-grid">${g.icons.map(i =>
          `<button type="button" class="icon-opt" data-icon="${esc(i.e)}" title="${esc(i.n)}" aria-label="${esc(i.n)}">${esc(i.e)}</button>`).join('')}</div>`).join('')}</div>
        <p class="small muted" style="margin:6px 0 0">Or type any emoji in the Icon box.</p></div>
      <div class="field"><label>Colour</label><div class="chips">${PALETTE.map(p => `<button type="button" class="chip swatch ${p === color ? 'active' : ''}" data-color="${p}" style="background:${p}" aria-label="Colour ${p}"></button>`).join('')}</div></div>
      ${existing ? '<button type="button" class="btn danger" data-delcat>Delete category</button>' : ''}
      ${existing && used ? `<p class="small muted">${used} expense(s) use this category. Deleting it moves them to "Other".</p>` : ''}
      <div class="sheet-foot"><button class="btn" type="submit">${existing ? 'Save' : 'Add category'}</button></div>
    </form>`, s => {
    const emojiIn = s.querySelector('#c-emoji'), nameIn = s.querySelector('#c-name'), iconName = s.querySelector('#c-icon-name');
    let iconPicked = !!existing; // once chosen by hand (or when editing), typing the name no longer changes the icon
    const showIcon = () => {
      const v = emojiIn.value.trim();
      s.querySelectorAll('[data-icon]').forEach(o => o.classList.toggle('active', o.dataset.icon === v));
      const hit = CATEGORY_ICONS.flatMap(g => g.icons).find(i => i.e === v);
      iconName.textContent = hit ? '· ' + hit.n : '';
    };
    showIcon();
    emojiIn.oninput = () => { iconPicked = true; showIcon(); };
    nameIn.oninput = () => { if (iconPicked) return; const e = suggestIcon(nameIn.value); emojiIn.value = e || '🏷️'; showIcon(); };
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if (b.dataset.icon) { emojiIn.value = b.dataset.icon; iconPicked = true; showIcon(); }
      else if (b.dataset.color) { color = b.dataset.color; s.querySelectorAll('[data-color]').forEach(c => c.classList.toggle('active', c.dataset.color === color)); }
      else if ('close' in b.dataset) askCloseSheet();
      else if ('delcat' in b.dataset) {
        if (db.categories.length <= 1) { toast('Keep at least one category'); return; }
        if (!confirm(`Delete "${existing.name}"? ${CAN_RESTORE}`)) return;
        const inIt = db.entries.filter(e => e.type === 'expense' && e.categoryId === existing.id);
        inIt.push(...db.recurring.filter(r => r.categoryId === existing.id));
        moveToTrash('category', existing, { moved: inIt.map(e => e.id) });
        if (inIt.length) { const other = otherCategory(); inIt.forEach(e => { e.categoryId = other.id; }); }
        persist(); closeSheet(); render(); toast('Moved to Recently deleted');
      }
    };
    s.onsubmit = ev => {
      ev.preventDefault();
      const name = s.querySelector('#c-name').value.trim(); if (!name) return;
      const emoji = s.querySelector('#c-emoji').value.trim() || '🏷️';
      if (existing) Object.assign(existing, { name, emoji, color });
      else db.categories.push({ id: uid(), name, emoji, color });
      persist(); closeSheet(); render(); toast('Saved');
    };
  });
}

/** `nameOf` can name entries that have no note of their own. */
function historyList(entries, nameOf = () => '') {
  return `<div class="form-label detail-label">History</div>${entries.length ? `<ul class="list">${sortNewest(entries).map(e => entryRow(e, null, true, nameOf(e), veil)).join('')}</ul>` : '<div class="empty">Nothing yet.</div>'}`;
}
/**
 * Asks for one value on a sheet of its own, then goes back to the sheet it was opened from (`back`).
 * `money` makes it an amount, where 0 is allowed; leaving it empty means 0 only when `emptyIsZero`. `save` gets the checked value.
 */
function askValue({ title, label, value, money: isMoney, emptyIsZero = false, hint = '', back, save }) {
  sheetParent = back;
  const shown = isMoney ? withCommas(String(value || (emptyIsZero ? '' : 0))) : value;
  openSheet(`<form autocomplete="off" novalidate>${sheetHead(esc(title))}
      <div class="field"><label for="ask-value">${esc(label)}</label><input id="ask-value" ${isMoney ? 'data-money inputmode="decimal" placeholder="Rs 0"' : 'maxlength="60"'} value="${esc(shown)}"></div>
      ${hint ? `<p class="hint">${esc(hint)}</p>` : ''}
      <div class="sheet-foot"><button class="btn" type="submit">Save</button></div></form>`, s => {
    const input = s.querySelector('#ask-value');
    setTimeout(() => { if (input.isConnected) { input.focus(); input.select(); } }, 50);
    s.onclick = ev => { if (ev.target.closest('[data-close]')) askCloseSheet(); };
    s.onsubmit = ev => {
      ev.preventDefault();
      const typed = input.value.trim(), v = !isMoney ? typed : typed || emptyIsZero ? parseSigned(typed) : null;
      if (isMoney ? v === null || v < 0 : !v) { toast(isMoney ? 'Enter a valid amount: digits only' : 'Enter a name'); input.focus(); return; }
      save(v); persist(); render(); closeSheet(); toast('Saved');
    };
  });
}
/** The one figure a page is about, with how far along it is (0 to 1) when that makes sense. */
const leadFigure = (label, v, share, left, right = '') => `<div class="small muted">${label}</div><div class="big-figure">${v}</div>
    ${share === null ? '' : `<div class="progress" aria-hidden="true"><div style="width:${Math.min(1, Math.max(0, share)) * 100}%"></div></div>`}
    <div class="split-text small muted"><span>${left}</span><span>${right}</span></div>`;
const factRow = (label, value, note = '') => `<div class="fact"><div class="grow">${label}</div><div class="right"><b>${value}</b>${note ? `<div class="small muted">${note}</div>` : ''}</div></div>`;

function personDetail(id, scroll = 0) {
  const p = db.people.find(x => x.id === id); if (!p) return;
  const s = personSummary(p);
  openSheet(`
    ${sheetHead(esc(p.name), sheetEye() + '<button type="button" class="link-btn" data-rename>Rename</button>')}
    ${leadFigure('Owes you', veil(s.outstanding), s.lent ? (s.returned + s.writtenOff) / s.lent : null, s.lent ? `Returned ${veil(s.returned)} of ${veil(s.lent)}` : 'Nothing lent yet')}
    ${s.writtenOff ? factRow('Written off', veil(s.writtenOff)) : ''}
    ${historyList(s.entries)}
    ${s.outstanding > 0.5 ? '<button class="btn danger" data-writeoff style="margin-top:12px">Won\'t come back: write off</button>' : ''}
    ${!s.used ? '<button class="btn danger" data-delperson>Delete</button>' : ''}
    <div class="sheet-foot two">${(s.outstanding > 0.5 ? ['repay', 'lend'] : ['lend', 'repay']).map((a, i) => `<button class="btn ${i ? 'secondary' : ''}" data-act="${a}">${a === 'lend' ? 'Lend more' : 'Money returned'}</button>`).join('')}</div>`, el => {
    el.scrollTop = scroll;
    openedDetail = () => personDetail(id, el.scrollTop);
    el.onclick = ev => {
      const b = ev.target.closest('button,[data-edit]'); if (!b) return;
      if (b.dataset.edit || b.dataset.act) { const top = el.scrollTop; sheetParent = () => personDetail(id, top); }
      if (b.dataset.edit) entryForm(db.entries.find(e => e.id === b.dataset.edit));
      else if (b.dataset.act) entryForm(null, { action: b.dataset.act, personId: id });
      else if ('close' in b.dataset) closeSheet();
      else if ('rename' in b.dataset) askValue({ title: 'Rename', label: 'Name', value: p.name, back: () => personDetail(id), save: n => { p.name = n; } });
      else if ('writeoff' in b.dataset) {
        if (confirm(`Write off ${money(s.outstanding)} that ${p.name} owes you? It will count against this month's savings.`)) {
          db.entries.push({ id: uid(), type: 'writeoff', action: 'writeoff', amount: s.outstanding, date: today(), personId: id, note: '', createdAt: new Date().toISOString(), origin: 'manual' });
          persist(); render(); personDetail(id); toast('Written off');
        }
      } else if ('delperson' in b.dataset && confirm(`Delete "${p.name}"? ${CAN_RESTORE}`)) { moveToTrash('person', p); persist(); closeSheet(); render(); toast('Moved to Recently deleted'); }
    };
  });
}

function committeeForm(existing) {
  const c = existing || { name: '', installment: '', months: 12, payoutTurn: 1, startMonth: today().slice(0, 7) };
  openSheet(`
    <form autocomplete="off">
      ${sheetHead(existing ? 'Edit committee' : 'New committee')}
      <div class="field"><label for="m-name">Name</label><input id="m-name" required maxlength="40" value="${esc(c.name)}" placeholder="e.g. Office committee"></div>
      <div class="row">
        <div class="field grow"><label for="m-inst">Monthly installment</label><input id="m-inst" data-money inputmode="decimal" placeholder="Rs 0" value="${esc(withCommas(String(c.installment)))}"></div>
        <div class="field" style="width:34%"><label for="m-months">Months</label><input id="m-months" inputmode="numeric" value="${esc(c.months)}"></div>
      </div>
      <div class="row">
        <div class="field grow"><label for="m-start">First month</label><input type="month" id="m-start" value="${esc(c.startMonth)}"></div>
        <div class="field" style="width:34%"><label for="m-turn">My payout turn</label><input id="m-turn" inputmode="numeric" value="${esc(c.payoutTurn)}"></div>
      </div>
      <p class="hint" id="m-sum"></p>
      ${committeeBeforeFields()}
      ${existing && !committeeSummary(existing).entries.length ? '<button type="button" class="btn danger" data-delcom>Delete committee</button>' : ''}
      <div class="sheet-foot"><button class="btn" type="submit">${existing ? 'Save' : 'Add committee'}</button></div>
    </form>`, s => {
    const upd = () => {
      const inst = parseAmount(s.querySelector('#m-inst').value) || 0, n = parseInt(s.querySelector('#m-months').value, 10) || 0;
      const turn = parseInt(s.querySelector('#m-turn').value, 10) || 1, start = s.querySelector('#m-start').value;
      s.querySelector('#m-sum').textContent = inst && n ? `You pay ${money(inst)} × ${n} = ${money(inst * n)} in total and receive ${money(inst * n)} at turn ${turn}${start ? ' (' + monthLabel(addMonths(start, turn - 1)) + ')' : ''}.` : '';
    };
    const old = committeeBefore(s, existing);
    upd(); old.show(); s.oninput = ev => { upd(); old.show(ev); };
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if ('close' in b.dataset) askCloseSheet();
      else if ('delcom' in b.dataset && confirm(`Delete this committee? ${CAN_RESTORE}`)) { moveToTrash('committee', existing, { recurring: db.recurring.filter(r => r.committeeId === existing.id) }); db.recurring = db.recurring.filter(r => r.committeeId !== existing.id); persist(); closeSheet(); render(); toast('Moved to Recently deleted'); }
    };
    s.onsubmit = ev => {
      ev.preventDefault();
      const name = s.querySelector('#m-name').value.trim();
      const installment = parseAmount(s.querySelector('#m-inst').value);
      const whole = v => (/^\s*\d+\s*$/.test(v) ? Number(v) : NaN);
      const months = whole(s.querySelector('#m-months').value);
      const payoutTurn = whole(s.querySelector('#m-turn').value);
      const startMonth = s.querySelector('#m-start').value || today().slice(0, 7);
      if (!isValidMonth(startMonth)) { toast('Check the first month'); return; }
      if (!name || !installment || !(months > 0 && months <= 600) || !(payoutTurn >= 1 && payoutTurn <= months)) { toast('Check the committee details'); return; }
      const c = { id: existing?.id || uid(), name, installment, months, payoutTurn, startMonth };
      const entries = old.entries(c); if (!entries) return; // a figure is wrong, and it said so
      if (existing) Object.assign(existing, c);
      else db.committees.push({ ...c, createdAt: new Date().toISOString() });
      db.entries.push(...entries);
      persist(); closeSheet(); render(); toast(entries.length ? 'Committee saved. Balances stay the same' : 'Committee saved');
    };
  });
}

function committeeDetail(id, scroll = 0) {
  const c = db.committees.find(x => x.id === id); if (!c) return;
  const s = committeeSummary(c), owing = s.net < -0.5;
  const installments = s.entries.filter(e => e.type === 'committee_pay').sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || '').localeCompare(b.createdAt || ''));
  const nameOf = e => (e.type === 'committee_pay' ? `Installment ${installments.indexOf(e) + 1}` : 'Payout received');
  openSheet(`
    ${sheetHead(esc(c.name), sheetEye() + '<button type="button" class="link-btn" data-editcom>Edit</button>')}
    ${leadFigure(owing ? 'Still to pay back' : 'Your money in it', `<span class="${owing ? 'bad' : ''}">${veil(Math.abs(s.net))}</span>`, s.paidCount / c.months, `${s.paidCount} of ${esc(c.months)} installments paid`, `${veil(c.installment)} a month`)}
    ${factRow(s.received > 0 ? 'Payout received' : `Payout, turn ${esc(c.payoutTurn)}`, veil(s.received > 0 ? s.received : s.total), s.received > 0 || !s.payoutMonth ? '' : esc(monthLabel(s.payoutMonth)))}
    ${historyList(s.entries, nameOf)}
    <div class="sheet-foot two"><button class="btn" data-act="cpay">Pay installment</button><button class="btn secondary" data-act="cpayout">Payout received</button></div>`, el => {
    el.scrollTop = scroll;
    openedDetail = () => committeeDetail(id, el.scrollTop);
    el.onclick = ev => {
      const b = ev.target.closest('button,[data-edit]'); if (!b) return;
      if (b.dataset.edit || b.dataset.act || 'editcom' in b.dataset) { const top = el.scrollTop; sheetParent = () => committeeDetail(id, top); }
      if (b.dataset.edit) entryForm(db.entries.find(e => e.id === b.dataset.edit));
      else if (b.dataset.act) entryForm(null, { action: b.dataset.act, committeeId: id, amount: b.dataset.act === 'cpay' ? String(c.installment) : String(s.total) });
      else if ('editcom' in b.dataset) committeeForm(c);
      else if ('close' in b.dataset) closeSheet();
    };
  });
}

function investmentForm(existing) {
  openSheet(`
    <form id="inv-form" autocomplete="off">
      ${sheetHead(existing ? 'Edit investment' : 'New investment')}
      <div class="field"><label for="i-name">Name</label><input id="i-name" required maxlength="60" value="${esc(existing?.name)}" placeholder="e.g. Meezan mutual fund"></div>
      <div class="field"><label for="i-kind">Type</label><select id="i-kind">${INVESTMENT_KINDS.map(k => `<option ${existing?.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
      ${existing ? '' : '<p class="hint">Next, you record the money you put in.</p>'}
      ${existing && !investmentSummary(existing).entries.length ? '<button type="button" class="btn danger" data-delinv>Delete investment</button>' : ''}
      <div class="sheet-foot"><button class="btn" type="submit">${existing ? 'Save' : 'Add investment'}</button></div>
    </form>`, s => {
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if ('close' in b.dataset) askCloseSheet();
      else if ('delinv' in b.dataset && confirm(`Delete this investment? ${CAN_RESTORE}`)) {
        moveToTrash('investment', existing, { valuations: db.valuations.filter(v => v.investmentId === existing.id), recurring: db.recurring.filter(r => r.investmentId === existing.id) });
        db.recurring = db.recurring.filter(r => r.investmentId !== existing.id);
        db.valuations = db.valuations.filter(v => v.investmentId !== existing.id);
        persist(); closeSheet(); render(); toast('Moved to Recently deleted');
      }
    };
    s.onsubmit = ev => {
      ev.preventDefault();
      const name = s.querySelector('#i-name').value.trim(); if (!name) return;
      const kind = s.querySelector('#i-kind').value;
      if (existing) { Object.assign(existing, { name, kind }); persist(); closeSheet(); render(); toast('Saved'); }
      else {
        const inv = { id: uid(), name, kind, createdAt: new Date().toISOString() };
        db.investments.push(inv); persist(); render();
        entryForm(null, { action: 'invest', investmentId: inv.id });
      }
    };
  });
}

function investmentDetail(id, scroll = 0) {
  const inv = db.investments.find(i => i.id === id); if (!inv) return;
  const s = investmentSummary(inv);
  const valRows = s.vals.map(v => `<li><div class="grow"><div>Value updated</div><div class="small muted">${esc(shortDate(v.date))}</div></div><span class="amt">${veil(v.value)}</span>
    <button class="btn small danger" data-delval="${esc(v.id)}" aria-label="Remove value">✕</button></li>`).reverse().join('');
  openSheet(`
    ${sheetHead(esc(inv.name), sheetEye() + '<button type="button" class="link-btn" data-editinv>Edit</button>')}
    ${leadFigure('Worth now', veil(s.current), null, `Put in ${veil(s.invested)} · ${esc(inv.kind)}`)}
    ${returnStats(s)}
    <form id="val-form">
      <div class="row value-row">
        <div class="field grow"><label for="v-amt">What is it worth now?</label><input id="v-amt" data-money inputmode="decimal" placeholder="Rs 0"></div>
        <div class="field"><label for="v-date">As of</label><input type="date" id="v-date" value="${today()}"></div>
      </div>
    </form>
    ${historyList(s.entries, e => (e.type === 'invest' ? 'Put in' : 'Cashed out'))}
    ${valRows ? `<ul class="list">${valRows}</ul>` : ''}
    <button class="btn secondary" data-act="divest" style="margin-top:12px">Cash out</button>
    <div class="sheet-foot two"><button class="btn" type="submit" form="val-form">Update value</button><button class="btn secondary" data-act="invest">Put in more</button></div>`, el => {
    el.scrollTop = scroll;
    openedDetail = () => investmentDetail(id, el.scrollTop);
    el.onclick = ev => {
      const b = ev.target.closest('button,[data-edit]'); if (!b) return;
      if (b.dataset.edit || b.dataset.act || 'editinv' in b.dataset) { const top = el.scrollTop; sheetParent = () => investmentDetail(id, top); }
      if (b.dataset.edit) entryForm(db.entries.find(e => e.id === b.dataset.edit));
      else if (b.dataset.act) entryForm(null, { action: b.dataset.act, investmentId: id });
      else if ('editinv' in b.dataset) investmentForm(inv);
      else if ('close' in b.dataset) closeSheet();
      else if (b.dataset.delval) {
        const v = db.valuations.find(x => x.id === b.dataset.delval);
        if (v && confirm(`Remove the value ${money(v.value)}? ${CAN_RESTORE}`)) { moveToTrash('value', v); persist(); render(); investmentDetail(id); toast('Moved to Recently deleted'); }
      }
    };
    el.onsubmit = ev => {
      ev.preventDefault();
      const value = parseAmount(el.querySelector('#v-amt').value);
      if (value === null) { toast('Enter the current value'); return; }
      const vdate = el.querySelector('#v-date').value || today();
      if (!isValidDate(vdate)) { toast('Check the date'); return; }
      db.valuations.push({ id: uid(), investmentId: id, date: vdate, value, createdAt: new Date().toISOString() });
      persist(); render(); investmentDetail(id); toast('Value updated');
    };
  });
}

/* ---------------- Recently deleted ----------------
   A deleted item moves to db.trash, so it no longer counts anywhere but can be put back
   for 30 days. Before everything is deleted or replaced at once, a full copy of the data
   goes to a separate storage key, which the new, empty data cannot overwrite. */

const CAN_RESTORE = `You can restore it from Settings for ${KEEP_DAYS} days.`;

function moveToTrash(kind, item, extra = {}) {
  const part = TRASH_KINDS[kind];
  db[part] = db[part].filter(x => x.id !== item.id);
  db.trash.push({ kind, deletedAt: new Date().toISOString(), item, ...extra });
}

/** The category that takes the expenses of a deleted one. */
function otherCategory() {
  let other = db.categories.find(c => c.id === 'other');
  if (!other) { other = { id: 'other', name: 'Other', emoji: '📦', color: '#7a7f8a' }; db.categories.push(other); }
  return other;
}

/** Recurring items in use and deleted ones, which must stay in step with their entries too. */
const everyRecurring = () => [...db.recurring, ...db.trash.flatMap(t => (t.kind === 'recurring' ? [t.item] : t.recurring || []))];

/** Puts one deleted item back, with whatever it needs. Returns false if something it needs is gone for good. */
function restoreFromTrash(t) {
  const { kind, item } = t;
  const recurs = kind === 'recurring'; // copes with a missing account by asking for another
  const needs = [['account', !recurs && item.accountId], ['account', item.toAccountId], ['person', item.personId], ['committee', item.committeeId], ['investment', item.investmentId]]
    .filter(([k, id]) => id && !db[TRASH_KINDS[k]].some(x => x.id === id));
  const parents = needs.map(([k, id]) => db.trash.find(x => x.kind === k && x.item.id === id)).filter(p => p || !recurs);
  if (parents.includes(undefined)) return false;
  for (const p of new Set(parents)) restoreFromTrash(p);

  db.trash = db.trash.filter(x => x !== t);
  const part = TRASH_KINDS[kind];
  const live = db[part].find(x => x.id === item.id);
  if (!live) db[part].push(item);
  else if (kind === 'category') Object.assign(live, item); // "Other" was deleted and made again
  if (kind === 'account') sortAccounts();
  if (kind === 'investment') db.valuations.push(...t.valuations);
  if (t.recurring) db.recurring.push(...t.recurring);
  if (kind === 'category') [...db.entries, ...db.recurring].forEach(e => { if (e.categoryId === 'other' && t.moved.includes(e.id)) e.categoryId = item.id; });
  if (kind === 'entry') redoSettled(item);
  if ((item.type === 'expense' || (recurs && item.categoryId)) && !db.categories.some(c => c.id === item.categoryId)) {
    // Its category was deleted since: treat it like the other expenses of that category.
    const cat = db.trash.find(x => x.kind === 'category' && x.item.id === item.categoryId);
    if (cat) cat.moved.push(item.id);
    item.categoryId = otherCategory().id;
  }
  return true;
}

const SafetyCopies = {
  key: STORE_KEY + '-deleted',
  /** [{ deletedAt, reason: 'wipe' | 'restore', data }] from the last 30 days. */
  all() {
    try {
      return list(JSON.parse(localStorage.getItem(this.key))).filter(c => isObj(c.data) && stamp(c.deletedAt) && stillKept(c));
    } catch (e) { return []; }
  },
  set(copies) {
    try {
      if (copies.length) localStorage.setItem(this.key, JSON.stringify(copies)); else localStorage.removeItem(this.key);
      return true;
    } catch (e) { console.error('Could not keep a copy', e); return false; }
  },
  add(data, reason) { return this.set([...this.all(), { deletedAt: new Date().toISOString(), reason, data }]); },
};

const hasData = d => [d.entries, d.laterEntries || [], d.people, d.committees, d.investments, d.recurring, d.trash].some(x => x.length) || d.accounts.length > 1 || d.accounts.some(a => a.opening);

/** Forgets what has been kept for longer than 30 days. */
function dropExpired() {
  const kept = db.trash.filter(stillKept);
  if (kept.length !== db.trash.length) { db.trash = kept; persist(); }
  if (localStorage.getItem(SafetyCopies.key) !== null) SafetyCopies.set(SafetyCopies.all());
}

/** Brings back a full copy. What is in the app now takes its place in the list. */
function restoreCopy(copy) {
  const before = db, same = c => c.deletedAt === copy.deletedAt;
  let data;
  try { data = Store.normalize(copy.data); } catch (e) { toast('This copy cannot be read'); return false; }
  if (hasData(before) && !SafetyCopies.add(before, 'restore')) { toast('No room to keep what you have now. Free some space first.'); return false; }
  db = data;
  if (!persist()) { db = before; persist(); toast('Not enough space to restore. Free some space first.'); return false; }
  SafetyCopies.set(SafetyCopies.all().filter(c => !same(c)));
  applyTheme();
  return true;
}

const entriesText = n => `${n} ${n === 1 ? 'entry' : 'entries'}`;
const trashCount = () => db.trash.filter(stillKept).length + SafetyCopies.all().length;

/** Icon, name and small line for a deleted item. */
function trashLabel({ kind, item }) {
  if (kind === 'entry') {
    const t = entryTitle(item), note = (item.note || '').trim();
    return { emoji: t.emoji, name: note || t.name, sub: `${money(item.amount)} · ${shortDate(item.date)}` };
  }
  if (kind === 'value') return { emoji: '📈', name: `Value of ${invById(item.investmentId).name}`, sub: `${money(item.value)} · ${shortDate(item.date)}` };
  if (kind === 'recurring') return { emoji: recurEmoji(item), name: item.name, sub: `Recurring · ${money(item.amount)}` };
  const [emoji, sub] = { account: [item.emoji, 'Account'], category: [item.emoji, 'Category'], person: ['🤝', 'Person'], committee: ['🗓️', 'Committee'], investment: ['📈', 'Investment'] }[kind];
  return { emoji, name: item.name, sub };
}

/** What the page lists, newest first: full copies and single items. */
function trashRows() {
  return [
    ...SafetyCopies.all().map(c => ({ at: c.deletedAt, copy: c, emoji: '🗂️', name: c.reason === 'wipe' ? 'All data' : 'Data before a restore', sub: entriesText(list(c.data.entries).length), left: daysLeft(c) })),
    ...db.trash.map(t => ({ at: t.deletedAt, item: t, ...trashLabel(t), left: daysLeft(t) })),
  ].sort((a, b) => b.at.localeCompare(a.at));
}
function trashPage() {
  dropExpired();
  const rows = trashRows();
  return `<div class="card">
    <p class="small muted" style="margin-top:0">Deleted items stay here for ${KEEP_DAYS} days. They do not count in your balances or reports, and they are lost if you uninstall the app or clear its storage.</p>
    ${rows.length ? `<ul class="list">${rows.map((r, i) => `
      <li><div class="emoji">${esc(r.emoji)}</div>
        <div class="grow"><div class="title entry-name">${esc(r.name)}</div><div class="small muted">${esc(r.sub)}</div>
          <div class="small muted">Deleted ${esc(shortDate(isoDate(new Date(r.at))))} · ${r.left} ${r.left === 1 ? 'day' : 'days'} left</div></div>
        <button class="btn small secondary" data-restore="${i}" aria-label="Restore ${esc(r.name)}">Restore</button></li>`).join('')}</ul>
    <button class="btn danger" data-empty style="margin-top:10px">Delete for good…</button>`
      : '<div class="empty">Nothing here. Anything you delete can be restored from this list.</div>'}
  </div>`;
}
function mountTrashPage(el) {
  const rows = trashRows();
  el.onclick = ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if ('empty' in b.dataset) { emptyTrashSheet(rows.length); return; }
    const r = rows[Number(b.dataset.restore)]; if (!r) return;
    if (r.copy) {
      if (!confirm(`Bring back this data (${r.sub})? It replaces what is in the app now${hasData(db) ? ', which is then kept here instead' : ''}.`)) return;
      if (!restoreCopy(r.copy)) return;
    } else if (restoreFromTrash(r.item)) persist();
    else { toast('Cannot restore: something it belongs to was deleted for good'); return; }
    render(); toast('Restored');
  };
}

/** A form whose red button only works after typing DELETE. mountDeleteForm(el, onConfirm) makes it work. */
const deleteForm = button => `<form autocomplete="off">
      <div class="field"><label for="d-word">Type DELETE to confirm</label><input id="d-word" autocapitalize="characters" autocorrect="off" spellcheck="false" placeholder="DELETE"></div>
      <p class="hint bad" id="d-problem" hidden></p>
      <button class="btn danger solid" type="submit" disabled>${button}</button>
    </form>`;
function mountDeleteForm(el, onConfirm) {
  const word = el.querySelector('#d-word'), typed = () => word.value.trim() === 'DELETE';
  word.oninput = () => { el.querySelector('[type="submit"]').disabled = !typed(); };
  el.querySelector('form').onsubmit = ev => { ev.preventDefault(); if (typed()) onConfirm(); };
}

function emptyTrashSheet(n) {
  openSheet(`${sheetHead('Delete for good')}
    <p>${n === 1 ? 'The item' : `All ${n} items`} in Recently deleted will be removed now. This cannot be undone.</p>
    ${deleteForm('Delete for good')}`, s => {
    s.onclick = ev => { if (ev.target.closest('[data-close]')) closeSheet(); };
    mountDeleteForm(s, () => { db.trash = []; SafetyCopies.set([]); persist(); closeSheet(); render(); toast('Deleted for good'); });
  });
}

function wipePage() {
  const counts = [[db.accounts, 'account', 'accounts'], [db.entries, 'entry', 'entries'], [db.committees, 'committee', 'committees'], [db.investments, 'investment', 'investments'], [db.recurring, 'recurring entry', 'recurring entries']]
    .filter(([l]) => l.length).map(([l, one, many]) => `${l.length} ${l.length === 1 ? one : many}`).join(', ');
  return `<div class="card">
      <p style="margin-top:0">This removes everything in the app: ${counts ? `<b>${counts}</b>, ` : ''}your categories and your theme.${statementMail ? ' The monthly statement email is switched off too, and has to be set up again.' : ''}${driveBackup ? ' The copies in your Google Drive stay there.' : ''}</p>
      <p class="small muted">A copy is kept in Recently deleted for ${KEEP_DAYS} days. It is lost if you uninstall the app or clear its storage, so save a backup file as well.</p>
      <button type="button" class="btn secondary" data-savefile style="margin-bottom:14px">Save a backup file first</button>
      ${deleteForm('Delete all data')}
    </div>`;
}
function mountWipePage(el) {
  let fileSaved = false;
  const save = el.querySelector('[data-savefile]');
  save.onclick = async () => { if (await saveBackup()) { fileSaved = true; save.textContent = '✓ Backup file saved'; } };
  mountDeleteForm(el, () => {
    const kept = !hasData(db) || SafetyCopies.add(db, 'wipe');
    if (!kept && !fileSaved) {
      const p = el.querySelector('#d-problem');
      p.textContent = 'Nothing was deleted: there is no room on this device to keep a copy. Save a backup file first, then try again.'; p.hidden = false;
      return;
    }
    forgetStatementMail();
    db = Store.empty(); persist(); applyTheme();
    ui.settingsPage = null;
    if (history.state && history.state.page) history.replaceState({ sheet: true }, ''); // the welcome sheet takes this page's place
    render(); setupForm(true);
    toast(kept ? 'Deleted. To undo: Settings → Recently deleted' : 'All data deleted');
  });
}

/* ---------------- Events ---------------- */

document.querySelector('.tabs').addEventListener('click', ev => {
  const b = ev.target.closest('button[data-tab]');
  if (b) showTab(b.dataset.tab);
});
$('#fab').addEventListener('click', () => entryForm(null));
$('#eye-all').addEventListener('click', () => toggleAmounts());
$('#back').innerHTML = ICON.chevron;
$('#back').addEventListener('click', () => (ui.settingsPage ? leaveSettingsPage() : showTab(ui.tab)));
$('#close-app').innerHTML = ICON.close;
// Hide every amount again when the app goes to the background.
document.addEventListener('visibilitychange', () => { if (document.hidden && ui.showAmounts) toggleAmounts(false); });
$('#close-app').addEventListener('click', () => {
  const app = nativePlugin('App');
  if (app) return app.exitApp();
  window.close(); // works only for windows the browser lets a page close
  setTimeout(() => toast('To close, swipe the app away from your recent apps'), 300);
});
$('#sheet-backdrop').addEventListener('click', () => askCloseSheet());
$('#sheet').addEventListener('click', ev => { if (ev.target.closest('[data-eye]')) toggleAmounts(); });
// Date rows of the forms (dateRow): a tap anywhere opens the calendar, and the row says the date in words.
const isDateRow = el => el.matches('.form-row input[type=date]');
$('#sheet').addEventListener('click', ev => { if (isDateRow(ev.target)) { try { ev.target.showPicker(); } catch (e) { /* the browser opens it itself */ } } });
$('#sheet').addEventListener('input', ev => { if (isDateRow(ev.target)) ev.target.closest('.form-row').querySelector('[data-datetext]').textContent = dateText(ev.target.value); });
$('#sheet').addEventListener('input', ev => { sheetTyped = true; if ('money' in ev.target.dataset) commaInput(ev.target); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('#sheet').hidden) askCloseSheet(); });
/* Typing in a sheet: the phone's keyboard takes the lower half of the screen, and the sheet's title and
   Save button stay on top of what scrolls, so the field being typed in is moved between them. */
function showTypedField() {
  const s = $('#sheet'), field = document.activeElement;
  if (s.hidden || !s.contains(field) || !field.matches('input, select, textarea')) return;
  s.style.scrollPaddingTop = `${(s.querySelector('.sheet-head')?.offsetHeight || 0) + 8}px`;
  s.style.scrollPaddingBottom = `${(s.querySelector('.sheet-foot')?.offsetHeight || 0) + 8}px`;
  field.scrollIntoView({ block: 'nearest' });
}
/** Some phones lay the keyboard over the page instead of making the page shorter: lift the sheet above it. */
function liftSheet() {
  const v = window.visualViewport, page = document.documentElement, zoomed = v.scale > 1.01;
  const covered = zoomed ? 0 : Math.max(0, page.clientHeight - v.height);
  page.style.setProperty('--covered', `${covered}px`);
  page.style.setProperty('--keyboard', `${covered ? Math.max(0, covered - v.offsetTop) : 0}px`);
}
$('#sheet').addEventListener('focusin', () => requestAnimationFrame(showTypedField));
if (window.visualViewport) {
  visualViewport.addEventListener('resize', () => { liftSheet(); showTypedField(); });
  visualViewport.addEventListener('scroll', liftSheet);
}

/** Opens Reports on this month, at one of its tabs. */
function showReport(view) {
  Object.assign(ui, { reportBar: null, reportKind: 'month', reportAnchor: new Date(), reportView: view });
  showTab('reports');
}
const VIEW_ACTIONS = {
  edit: v => entryForm(db.entries.find(e => e.id === v)),
  spend: (v, el) => {
    const i = v.indexOf(':'), home = el.dataset.period === 'home';
    spendDetail({ by: v.slice(0, i), key: v.slice(i + 1), kind: home ? 'month' : ui.reportKind, anchor: home ? new Date() : new Date(ui.reportAnchor) });
  },
  seeall: () => showReport('spending'),
  go: v => showTab(v),
  accview: v => { ui.historyAcc = v; ui.historyAnchor = new Date(); ui.tab = 'history'; render(); window.scrollTo(0, 0); },
  histacc: v => { ui.historyAcc = v; render(); $('#view .chip.active').scrollIntoView({ block: 'nearest', inline: 'center' }); },
  day: (v, el) => { ui.historyDays[v] = el.getAttribute('aria-expanded') !== 'true'; render(); $(`#view [data-day="${v}"]`)?.focus({ preventScroll: true }); },
  alldays: v => { for (const b of document.querySelectorAll('#view [data-day]')) ui.historyDays[b.dataset.day] = v === 'open'; render(); $('#view [data-alldays]').focus({ preventScroll: true }); },
  hist: v => { ui.historyAnchor = shiftAnchor('month', ui.historyAnchor, Number(v)); render(); },
  bar: v => { ui.reportBar = Number(v); render(); $(`#view [data-bar="${ui.reportBar}"]`)?.focus({ preventScroll: true }); },
  rep: v => { ui.reportBar = null; ui.reportAnchor = shiftAnchor(ui.reportKind, ui.reportAnchor, Number(v)); render(); },
  kind: v => { ui.reportBar = null; ui.reportKind = v; ui.reportAnchor = new Date(); render(); },
  repview: v => { ui.reportView = v; render(); },
  repopen: v => { ui.reportOpen = ui.reportOpen === v ? null : v; render(); },
  budgetopen: () => { ui.budgetsOpen = !ui.budgetsOpen; render(); $('#budget-card .tap-in').focus({ preventScroll: true }); },
  oldentries: () => beforeSheet(),
  savedmonth: () => showReport('savings'),
  person: v => personDetail(v),
  com: v => committeeDetail(v),
  inv: v => investmentDetail(v),
  new: v => entryForm(null, { action: v }),
  newcom: () => committeeForm(),
  newinv: () => investmentForm(),
  page: v => openSettingsPage(v),
  advice: v => adviceDetail(v),
  useplan: () => planSheet(),
  adviceback: () => showHiddenAdvice(),
  acct: v => accountForm(db.accounts.find(a => a.id === v)),
  newacct: () => accountForm(),
  setup: () => setupForm(false),
  cat: v => categoryForm(db.categories.find(c => c.id === v)),
  newcat: () => categoryForm(),
  zakat: () => openZakat(),
  zakatnext: () => nextZakat(),
  card: v => cardDetail(v),
  paycard: v => payCardForm(v),
  lender: v => lenderDetail(v),
  payback: v => entryForm(null, { action: 'payback', personId: v, amount: String(borrowSummary(personById(v)).owed) }),
  lock: v => lockAction(v),
  comparerate: () => compareRateForm(),
  search: () => openSearch(),
  searchfilter: () => filterSheet(),
  searchmore: () => { ui.search.shown += SEARCH_PAGE; render(); },
  unfilter: v => clearFilter(v),
  drivesetup: () => driveForm(),
  drivenow: () => driveNow(),
  drivelater: () => driveLater(),
  paid: v => payNow(v),
  update: () => startUpdate(),
  checkupdate: () => checkForUpdate(true),
  reportpdf: v => exportReport(v),
  export: () => saveBackupFlow(),
  share: () => shareBackup(),
  backuplater: () => backupLater(),
  import: () => $('#import-file').click(),
  mailsetup: () => statementForm(),
  mailsample: () => sendSample(),
};
const VIEW_TARGETS = Object.keys(VIEW_ACTIONS).map(k => `[data-${k}]`).join();
$('#view').addEventListener('click', ev => {
  if (ev.target.closest('[data-banks]')) { ui.banksOpen = !ui.banksOpen; render(); return; }
  const el = ev.target.closest(VIEW_TARGETS);
  if (!el || !ev.currentTarget.contains(el)) return; // only what is inside the view, never the page around it
  for (const [k, fn] of Object.entries(VIEW_ACTIONS)) if (k in el.dataset) { fn(el.dataset[k], el); return; }
});
$('#view').addEventListener('input', ev => {
  if (ev.target.id === 'search-q') searchTyped(ev.target.value);
  if (SETTINGS_PAGES[ui.settingsPage]?.asks) pageTyped = true;
  if ('money' in ev.target.dataset) commaInput(ev.target);
});
$('#view').addEventListener('change', ev => {
  if (ev.target.id === 'import-file' && ev.target.files[0]) { importBackup(ev.target.files[0]); ev.target.value = ''; }
});

/* ---------------- Start ---------------- */

if (history.state && (history.state.sheet || history.state.page)) history.replaceState(null, ''); // reloaded with a sheet or settings page open
try { const raw = JSON.parse(localStorage.getItem(STORE_KEY)); if (raw && (raw.version || 1) < DATA_VERSION) persist(); } catch (e) { /* nothing saved yet */ } // keep migrated data
dropExpired();
applyTheme();
render();

/* ----- Start screen and first-time welcome ----- */

const WELCOME_CARDS = [
  { emoji: '🏦', title: 'All your money in one place', text: 'Add each bank account and your cash. ATM withdrawals, card purchases and transfers keep every balance right.' },
  { emoji: '📊', title: 'See where it goes', text: 'Every expense has a category. Weekly, monthly and yearly reports show your biggest spending areas.' },
  { emoji: '🌱', title: 'Watch your savings grow', text: 'Income minus spending is what you saved. Track lending, committees and investments, and whether they are growing.' },
];

function showWelcome() {
  const el = document.createElement('div');
  el.id = 'welcome';
  el.innerHTML = `
    <button class="wl-skip" data-skip>Skip</button>
    <div class="wl-track">${WELCOME_CARDS.map(c => `
      <section class="wl-card"><div class="wl-emoji">${c.emoji}</div><h2>${esc(c.title)}</h2><p>${esc(c.text)}</p></section>`).join('')}</div>
    <div class="wl-dots">${WELCOME_CARDS.map((_, i) => `<span class="${i ? '' : 'on'}"></span>`).join('')}</div>
    <button class="btn wl-next" data-next>Next</button>`;
  document.body.appendChild(el);
  const track = el.querySelector('.wl-track'), next = el.querySelector('[data-next]');
  const index = () => Math.round(track.scrollLeft / track.clientWidth);
  const update = () => {
    const i = index();
    el.querySelectorAll('.wl-dots span').forEach((d, j) => d.classList.toggle('on', j === i));
    next.textContent = i === WELCOME_CARDS.length - 1 ? 'Get started' : 'Next';
  };
  const finish = () => {
    db.settings.welcomeSeen = true; persist();
    el.classList.add('hide');
    setTimeout(() => el.remove(), 350);
    if (!db.settings.setupDone && db.entries.length === 0) setupForm(true);
  };
  track.addEventListener('scroll', () => requestAnimationFrame(update), { passive: true });
  el.addEventListener('click', ev => {
    if (ev.target.closest('[data-skip]')) finish();
    else if (ev.target.closest('[data-next]')) {
      const i = index();
      if (i >= WELCOME_CARDS.length - 1) finish();
      else track.scrollTo({ left: (i + 1) * track.clientWidth, behavior: 'smooth' });
    }
  });
}

function afterSplash() {
  const firstRun = !db.settings.setupDone && db.entries.length === 0;
  if (firstRun && !db.settings.welcomeSeen) showWelcome();
  else if (firstRun) setupForm(true);
}

(function hideSplash() {
  const splash = $('#splash');
  if (!splash) return afterSplash();
  // Show it about a second on a fresh launch; skip the wait on reloads in the same session.
  const seen = sessionStorage.getItem('splashSeen');
  sessionStorage.setItem('splashSeen', '1');
  const wait = seen || matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1100;
  setTimeout(() => {
    splash.classList.add('hide');
    afterSplash();
    setTimeout(() => splash.remove(), 500);
  }, wait);
})();

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
// Android back button: close an open sheet, then go back to Home, then leave the app.
const appPlugin = nativePlugin('App');
if (appPlugin) {
  appPlugin.addListener('backButton', () => {
    if (Lock.locked) appPlugin.exitApp();
    else if (!$('#sheet').hidden) askCloseSheet();
    else if (ui.settingsPage) leaveSettingsPage();
    else if (ui.search) showTab(ui.tab);
    else if (ui.tab !== 'home') showTab('home');
    else appPlugin.exitApp();
  });
  appPlugin.addListener('resume', onAppResume);
}
// Tapping a reminder opens Home, where the item can be confirmed.
nativePlugin('LocalNotifications')?.addListener('localNotificationActionPerformed', () => { if ($('#sheet').hidden) showTab('home'); });
syncReminders();
// Left open overnight: show what became due today.
let shownDay = today();
document.addEventListener('visibilitychange', () => { if (document.hidden) return; syncReminders(); if (shownDay !== today()) { shownDay = today(); render(); } });
checkForUpdate();
// The Android app ships its files inside the APK, so it needs no service worker.
if (!NATIVE && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW failed', err)));
}
