'use strict';

/* ============================================================
   Expense Manager: a personal, offline-first expense tracker.
   All data lives on the device (localStorage). The storage layer
   is isolated in `Store` so a Google Drive sync can be added later.
   ============================================================ */

const STORE_KEY = 'expense-manager-v1';
const DATA_VERSION = 1;

const ENTRY_TYPES = {
  expense:  { label: 'Expense',        short: 'Expense',  sign: -1 },
  saving:   { label: 'Move to savings', short: 'Savings', sign: 0 },
  income:   { label: 'Income',         short: 'Income',   sign: 1 },
  invest:   { label: 'Invest from savings', short: 'Invest', sign: 0 },
  withdraw: { label: 'Use from savings', short: 'Use savings', sign: 0 },
  transfer: { label: 'Transfer', short: 'Transfer', sign: 0 },
};
const MAIN_TYPES = ['expense', 'transfer', 'income'];
const MORE_TYPES = ['saving', 'withdraw', 'invest'];
// Entry types that move money in or out of one account (Bank, Cash...).
const ACCOUNT_TYPES = ['expense', 'income', 'saving', 'withdraw'];

const DEFAULT_ACCOUNTS = [
  { id: 'bank', name: 'Bank', emoji: '🏦', opening: 0 },
  { id: 'cash', name: 'Cash', emoji: '💵', opening: 0 },
];

const DEFAULT_CATEGORIES = [
  { id: 'home',       name: 'Home (general)',   emoji: '🏠', color: '#4f7cff' },
  { id: 'groceries',  name: 'Groceries',        emoji: '🛒', color: '#22a06b' },
  { id: 'renovation', name: 'Home renovation',  emoji: '🔨', color: '#e2683c' },
  { id: 'utilities',  name: 'Utility bills',    emoji: '💡', color: '#d4a017' },
  { id: 'transport',  name: 'Transport & fuel', emoji: '🚗', color: '#8e5cd9' },
  { id: 'health',     name: 'Health',           emoji: '💊', color: '#e5484d' },
  { id: 'education',  name: 'Education',        emoji: '📚', color: '#0e9aa7' },
  { id: 'dining',     name: 'Dining & outings', emoji: '🍽️', color: '#c2185b' },
  { id: 'family',     name: 'Family & gifts',   emoji: '🎁', color: '#6d8a1f' },
  { id: 'other',      name: 'Other',            emoji: '📦', color: '#7a7f8a' },
];

const INVESTMENT_KINDS = ['Mutual fund', 'Stocks', 'Gold', 'Property', 'National Savings', 'Bank deposit', 'Business', 'Crypto', 'Other'];
const PALETTE = ['#4f7cff', '#22a06b', '#e2683c', '#d4a017', '#8e5cd9', '#e5484d', '#0e9aa7', '#c2185b', '#6d8a1f', '#7a7f8a'];

/* ---------------- Storage ---------------- */

const Store = {
  empty() {
    return {
      version: DATA_VERSION,
      categories: DEFAULT_CATEGORIES.map(c => ({ ...c })),
      accounts: DEFAULT_ACCOUNTS.map(a => ({ ...a })),
      entries: [],
      investments: [],
      valuations: [],
      settings: { openingSavings: 0, openingDate: today(), setupDone: false, lastAccount: 'bank' },
      updatedAt: new Date().toISOString(),
    };
  },
  load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return this.empty();
      return this.normalize(JSON.parse(raw));
    } catch (e) {
      console.error('Could not read saved data', e);
      return this.empty();
    }
  },
  save(data) {
    data.updatedAt = new Date().toISOString();
    localStorage.setItem(STORE_KEY, JSON.stringify(data));
  },
  normalize(d) {
    if (!d || typeof d !== 'object') throw new Error('Not a valid backup file');
    const out = this.empty();
    if (Array.isArray(d.categories) && d.categories.length) out.categories = d.categories;
    for (const k of ['entries', 'investments', 'valuations']) if (Array.isArray(d[k])) out[k] = d[k];
    if (d.settings && typeof d.settings === 'object') out.settings = { ...out.settings, ...d.settings };
    if (Array.isArray(d.accounts) && d.accounts.length) out.accounts = d.accounts;
    else if (out.settings.openingBalance) out.accounts[0].opening = out.settings.openingBalance; // data from before accounts existed
    delete out.settings.openingBalance;
    const firstAcc = out.accounts[0].id;
    for (const e of out.entries) {
      if (ACCOUNT_TYPES.includes(e.type) && !out.accounts.some(a => a.id === e.accountId)) e.accountId = firstAcc;
    }
    out.updatedAt = d.updatedAt || out.updatedAt;
    return out;
  },
};


/* ---------------- Helpers ---------------- */

const numFmt = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 0 });
const money = n => (n < 0 ? '-' : '') + 'Rs ' + numFmt.format(Math.abs(Math.round(n)));
const pct = n => (n > 0 ? '+' : '') + (Math.round(n * 10) / 10) + '%';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = sel => document.querySelector(sel);

const pad = n => String(n).padStart(2, '0');
const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => isoDate(new Date());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const prettyDate = s => { const d = parseDate(s); return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const shortDate = s => { const d = parseDate(s); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };

/** Returns {start, end (exclusive), label} for a period containing `anchor`. Weeks start on Monday. */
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
const inRange = (e, r) => e.date >= isoDate(r.start) && e.date < isoDate(r.end);

const catById = id => db.categories.find(c => c.id === id) || { id, name: 'Unknown', emoji: '❔', color: '#999' };
const invById = id => db.investments.find(i => i.id === id) || { id, name: 'Deleted investment' };

function sumBy(entries, type) { return entries.filter(e => e.type === type).reduce((s, e) => s + e.amount, 0); }

function totals(entries) {
  return {
    spent: sumBy(entries, 'expense'),
    saved: sumBy(entries, 'saving'),
    income: sumBy(entries, 'income'),
    invested: sumBy(entries, 'invest'),
    withdrawn: sumBy(entries, 'withdraw'),
  };
}

function byCategory(entries) {
  const map = new Map();
  for (const e of entries) if (e.type === 'expense') map.set(e.categoryId, (map.get(e.categoryId) || 0) + e.amount);
  return [...map.entries()].map(([id, amount]) => ({ cat: catById(id), amount })).sort((a, b) => b.amount - a.amount);
}

/** Savings not yet invested: starting savings + moved in − invested − used. */
function savingsBalance() {
  const t = totals(db.entries);
  return (db.settings.openingSavings || 0) + t.saved - t.invested - t.withdrawn;
}

/** One account's balance: opening + income + from savings + transfers in − spent − to savings − transfers out. */
function accountBalance(id) {
  const acc = db.accounts.find(a => a.id === id);
  let bal = acc ? Number(acc.opening) || 0 : 0;
  for (const e of db.entries) {
    if (e.type === 'transfer') {
      if (e.toAccountId === id) bal += e.amount;
      if (e.fromAccountId === id) bal -= e.amount;
    } else if (e.accountId === id) {
      if (e.type === 'income' || e.type === 'withdraw') bal += e.amount;
      else if (e.type === 'expense' || e.type === 'saving') bal -= e.amount;
    }
  }
  return bal;
}
/** Money available to spend across all accounts (savings and investments not included). */
const currentBalance = () => db.accounts.reduce((s, a) => s + accountBalance(a.id), 0);
const accById = id => db.accounts.find(a => a.id === id) || { id, name: 'Deleted account', emoji: '❔' };
const defaultAccount = () => (db.accounts.some(a => a.id === db.settings.lastAccount) ? db.settings.lastAccount : db.accounts[0].id);

/** Investment summary: amount put in, latest value, gain and status. */
function investmentSummary(inv) {
  const invested = db.entries.filter(e => e.type === 'invest' && e.investmentId === inv.id).reduce((s, e) => s + e.amount, 0);
  const vals = db.valuations.filter(v => v.investmentId === inv.id).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const latest = vals[vals.length - 1];
  const prev = vals[vals.length - 2];
  const current = latest ? latest.value : invested;
  const gain = current - invested;
  const ret = invested > 0 ? (gain / invested) * 100 : 0;
  let status = 'new';
  if (latest && invested > 0) status = ret > 1 ? 'growing' : ret < -1 ? 'losing' : 'stagnant';
  const lastChange = latest && prev && prev.value > 0 ? ((latest.value - prev.value) / prev.value) * 100 : null;
  return { invested, current, gain, ret, status, latest, lastChange, vals };
}
const STATUS_LABEL = { growing: 'Growing', stagnant: 'Stagnant', losing: 'Losing', new: 'No value yet' };

function entryTitle(e) {
  if (e.type === 'expense') { const c = catById(e.categoryId); return { emoji: c.emoji, name: c.name }; }
  if (e.type === 'saving') return { emoji: '🏦', name: 'Moved to savings' };
  if (e.type === 'income') return { emoji: '💰', name: 'Income' };
  if (e.type === 'invest') return { emoji: '📈', name: 'Invested: ' + invById(e.investmentId).name };
  if (e.type === 'transfer') return { emoji: '🔁', name: `${accById(e.fromAccountId).name} → ${accById(e.toAccountId).name}` };
  return { emoji: '↩️', name: 'Used from savings' };
}
function entryAmountHtml(e) {
  const cls = e.type === 'expense' ? '' : e.type === 'income' ? 'good' : 'muted';
  const sign = e.type === 'expense' ? '-' : e.type === 'income' ? '+' : '';
  return `<span class="amt ${cls}">${sign}${money(e.amount)}</span>`;
}
function entryRow(e) {
  const t = entryTitle(e);
  return `<li class="tap" data-edit="${esc(e.id)}">
    <div class="emoji">${t.emoji}</div>
    <div class="grow"><div class="title">${esc(t.name)}</div>
      <div class="small muted title">${esc([ACCOUNT_TYPES.includes(e.type) && db.accounts.length > 1 ? accById(e.accountId).name : '', e.note || shortDate(e.date)].filter(Boolean).join(' · '))}</div></div>
    ${entryAmountHtml(e)}</li>`;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2200);
}

let db = Store.load();
const persist = () => Store.save(db);

/* ---------------- Views ---------------- */

const ui = { tab: 'home', reportKind: 'month', reportAnchor: new Date(), historyAnchor: new Date() };

const TITLES = { home: 'Home', history: 'History', reports: 'Reports', invest: 'Savings & investments', settings: 'Settings' };

function render() {
  $('#title').textContent = TITLES[ui.tab];
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === ui.tab));
  $('#view').innerHTML = VIEWS[ui.tab]();
  window.scrollTo(0, 0);
}

const VIEWS = {
  home() {
    const r = periodRange('month', new Date());
    const month = db.entries.filter(e => inRange(e, r));
    const t = totals(month);
    const cats = byCategory(month).slice(0, 3);
    const recent = [...db.entries].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).slice(0, 6);
    const bal = currentBalance();
    return `
      <div class="card">
        <h2>${esc(r.label)}</h2>
        <div class="stats">
          <div class="stat big"><div class="label">Current balance (available to spend)</div><div class="value ${bal < 0 ? 'bad' : ''}">${money(bal)}</div>
            <div class="row" style="flex-wrap:wrap;gap:4px 14px;margin-top:6px">${db.accounts.map(a => { const v = accountBalance(a.id); return `<span class="small"><span class="muted">${a.emoji} ${esc(a.name)}</span> <b class="${v < 0 ? 'bad' : ''}">${money(v)}</b></span>`; }).join('')}</div></div>
          <div class="stat"><div class="label">Spent this month</div><div class="value">${money(t.spent)}</div></div>
          <div class="stat"><div class="label">Moved to savings</div><div class="value">${money(t.saved)}</div></div>
          <div class="stat"><div class="label">Income this month</div><div class="value">${money(t.income)}</div></div>
          <div class="stat"><div class="label">Savings balance</div><div class="value">${money(savingsBalance())}</div></div>
        </div>
      </div>
      <div class="card">
        <h2>Top spending this month</h2>
        ${cats.length ? `<ul class="list">${cats.map(({ cat, amount }) => `
          <li><div class="emoji">${cat.emoji}</div>
            <div class="grow"><div class="row between"><span class="title">${esc(cat.name)}</span><span class="amt">${money(amount)}</span></div>
            <div class="bar"><div style="width:${(amount / t.spent) * 100}%;background:${esc(cat.color)}"></div></div></div></li>`).join('')}</ul>`
          : `<div class="empty">No expenses yet this month.<br>Tap <b>+</b> to add one.</div>`}
      </div>
      <div class="card">
        <div class="row between"><h2>Recent</h2>${recent.length ? '<button class="btn small secondary" data-go="history">See all</button>' : ''}</div>
        ${recent.length ? `<ul class="list">${recent.map(entryRow).join('')}</ul>` : '<div class="empty">Nothing recorded yet.</div>'}
      </div>`;
  },

  history() {
    const r = periodRange('month', ui.historyAnchor);
    const items = db.entries.filter(e => inRange(e, r)).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    const t = totals(items);
    const groups = new Map();
    for (const e of items) { if (!groups.has(e.date)) groups.set(e.date, []); groups.get(e.date).push(e); }
    return `
      <div class="period-nav"><button data-hist="-1" aria-label="Previous month">‹</button><strong>${esc(r.label)}</strong><button data-hist="1" aria-label="Next month">›</button></div>
      <div class="card"><div class="row between"><span class="muted">Spent</span><span class="amt">${money(t.spent)}</span></div>
        <div class="row between small"><span class="muted">Moved to savings</span><span class="amt">${money(t.saved)}</span></div></div>
      ${items.length ? [...groups.entries()].map(([date, list]) => `
        <div class="day-head">${esc(prettyDate(date))}</div>
        <div class="card" style="padding:4px 14px"><ul class="list">${list.map(entryRow).join('')}</ul></div>`).join('')
        : '<div class="empty">No entries in this month.</div>'}`;
  },

  reports() {
    const k = ui.reportKind;
    const r = periodRange(k, ui.reportAnchor);
    const items = db.entries.filter(e => inRange(e, r));
    const t = totals(items);
    const prevR = periodRange(k, shiftAnchor(k, ui.reportAnchor, -1));
    const prevSpent = sumBy(db.entries.filter(e => inRange(e, prevR)), 'expense');
    const change = prevSpent > 0 ? ((t.spent - prevSpent) / prevSpent) * 100 : null;
    const cats = byCategory(items);

    // Spending over time: days for week/month, months for year.
    const buckets = [];
    if (k === 'year') {
      for (let m = 0; m < 12; m++) buckets.push({ label: MONTHS[m][0], from: new Date(r.start.getFullYear(), m, 1), to: new Date(r.start.getFullYear(), m + 1, 1) });
    } else {
      for (let d = new Date(r.start); d < r.end; d = addDays(d, 1)) {
        const day = d.getDate();
        const label = k === 'week' ? DAYS[d.getDay()][0] : (day === 1 || day % 5 === 0 ? String(day) : '');
        buckets.push({ label, from: new Date(d), to: addDays(d, 1) });
      }
    }
    for (const b of buckets) b.value = sumBy(items.filter(e => inRange(e, { start: b.from, end: b.to })), 'expense');
    const maxB = Math.max(1, ...buckets.map(b => b.value));
    const outflow = t.spent + t.saved;

    return `
      <div class="seg">${['week', 'month', 'year'].map(x => `<button data-kind="${x}" class="${x === k ? 'active' : ''}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}</div>
      <div class="period-nav"><button data-rep="-1" aria-label="Previous">‹</button><strong>${esc(r.label)}</strong><button data-rep="1" aria-label="Next">›</button></div>
      <div class="card">
        <div class="stats">
          <div class="stat big"><div class="label">Total spent</div><div class="value">${money(t.spent)}</div>
            ${change !== null ? `<div class="small ${change > 0 ? 'bad' : 'good'}">${pct(change)} vs previous ${k}</div>` : ''}</div>
          <div class="stat"><div class="label">Moved to savings</div><div class="value">${money(t.saved)}</div></div>
          <div class="stat"><div class="label">Invested</div><div class="value">${money(t.invested)}</div></div>
          ${t.income ? `<div class="stat"><div class="label">Income</div><div class="value">${money(t.income)}</div></div>
          <div class="stat"><div class="label">Saving rate</div><div class="value">${Math.round((t.saved / t.income) * 100)}%</div></div>` : ''}
        </div>
        ${outflow > 0 ? `<div class="small muted" style="margin-top:10px">Spent vs saved</div>
          <div class="bar" style="height:14px;display:flex"><div style="width:${(t.spent / outflow) * 100}%;background:var(--danger);border-radius:0"></div><div style="width:${(t.saved / outflow) * 100}%;background:var(--good);border-radius:0"></div></div>
          <div class="row between small muted"><span>Spent ${Math.round((t.spent / outflow) * 100)}%</span><span>Saved ${Math.round((t.saved / outflow) * 100)}%</span></div>` : ''}
      </div>
      <div class="card">
        <h2>Spending over time</h2>
        <div class="chart">${buckets.map(b => `<div class="col" title="${esc(money(b.value))}"><div class="b ${b.value ? '' : 'zero'}" style="height:${(b.value / maxB) * 100}%"></div></div>`).join('')}</div>
        <div class="chart-labels">${buckets.map(b => `<span>${esc(b.label)}</span>`).join('')}</div>
        <div class="small muted" style="margin-top:6px">Highest: ${money(maxB === 1 && !buckets.some(b => b.value) ? 0 : maxB)}</div>
      </div>
      <div class="card">
        <h2>Where the money went</h2>
        ${cats.length ? `<ul class="list">${cats.map(({ cat, amount }) => `
          <li><div class="emoji">${cat.emoji}</div>
            <div class="grow"><div class="row between"><span class="title">${esc(cat.name)}</span><span class="amt">${money(amount)}</span></div>
            <div class="row"><div class="bar grow"><div style="width:${(amount / t.spent) * 100}%;background:${esc(cat.color)}"></div></div>
            <span class="small muted" style="width:40px;text-align:right">${Math.round((amount / t.spent) * 100)}%</span></div></div></li>`).join('')}</ul>`
          : '<div class="empty">No expenses in this period.</div>'}
      </div>
      ${db.accounts.length > 1 && t.spent ? `<div class="card">
        <h2>Paid from</h2>
        <ul class="list">${db.accounts.map(a => ({ a, v: items.filter(e => e.type === 'expense' && e.accountId === a.id).reduce((x, e) => x + e.amount, 0) })).filter(x => x.v).sort((x, y) => y.v - x.v).map(({ a, v }) => `
          <li><div class="emoji">${a.emoji}</div><div class="grow title">${esc(a.name)}</div><span class="small muted">${Math.round((v / t.spent) * 100)}%</span><span class="amt">${money(v)}</span></li>`).join('')}</ul>
      </div>` : ''}`;
  },

  invest() {
    const t = totals(db.entries);
    const sums = db.investments.map(inv => ({ inv, s: investmentSummary(inv) }));
    const totalIn = sums.reduce((a, x) => a + x.s.invested, 0);
    const totalNow = sums.reduce((a, x) => a + x.s.current, 0);
    const totalGain = totalNow - totalIn;
    return `
      <div class="card">
        <h2>Savings</h2>
        <div class="stats">
          <div class="stat big"><div class="label">Savings balance (not yet invested)</div><div class="value">${money(savingsBalance())}</div></div>
          ${db.settings.openingSavings ? `<div class="stat"><div class="label">Starting savings</div><div class="value">${money(db.settings.openingSavings)}</div></div>` : ''}
          <div class="stat"><div class="label">Total moved to savings</div><div class="value">${money(t.saved)}</div></div>
          <div class="stat"><div class="label">Used from savings</div><div class="value">${money(t.withdrawn)}</div></div>
        </div>
        <div class="btn-row"><button class="btn secondary" data-add="saving">+ To savings</button><button class="btn secondary" data-add="withdraw">Use savings</button></div>
      </div>
      <div class="card">
        <h2>Investments</h2>
        ${db.investments.length ? `
          <div class="stats" style="margin-bottom:8px">
            <div class="stat"><div class="label">Put in</div><div class="value">${money(totalIn)}</div></div>
            <div class="stat"><div class="label">Worth now</div><div class="value">${money(totalNow)}</div>
              <div class="small ${totalGain > 0 ? 'good' : totalGain < 0 ? 'bad' : 'muted'}">${totalGain >= 0 ? '+' : ''}${money(totalGain)}${totalIn ? ' (' + pct((totalGain / totalIn) * 100) + ')' : ''}</div></div>
          </div>
          <ul class="list">${sums.map(({ inv, s }) => `
            <li class="tap" data-inv="${esc(inv.id)}">
              <div class="emoji">📈</div>
              <div class="grow"><div class="title">${esc(inv.name)}</div>
                <div class="small muted">${esc(inv.kind)} · put in ${money(s.invested)}</div></div>
              <div class="right"><div class="amt">${money(s.current)}</div>
                <span class="badge ${s.status}">${STATUS_LABEL[s.status]}${s.status !== 'new' && s.invested ? ' ' + pct(s.ret) : ''}</span></div>
            </li>`).join('')}</ul>`
          : '<div class="empty">No investments yet. Add one, then move savings into it.</div>'}
        <div class="btn-row"><button class="btn" data-newinv>+ New investment</button>${db.investments.length ? '<button class="btn secondary" data-add="invest">Invest savings</button>' : ''}</div>
        <p class="small muted">Update each investment's current value from time to time. It shows as <b>Growing</b> above +1%, <b>Losing</b> below −1%, and <b>Stagnant</b> in between.</p>
      </div>`;
  },

  settings() {
    return `
      <div class="card">
        <h2>Accounts <span class="sub">(where your money is)</span></h2>
        <ul class="list">${db.accounts.map(a => `
          <li class="tap" data-acct="${esc(a.id)}"><div class="emoji">${a.emoji}</div>
            <div class="grow"><div class="title">${esc(a.name)}</div><div class="small muted">Starting balance ${money(a.opening || 0)}</div></div>
            <span class="amt">${money(accountBalance(a.id))}</span><span class="muted">›</span></li>`).join('')}</ul>
        <div class="row between small" style="margin-top:6px"><span class="muted">Starting savings</span><span>${money(db.settings.openingSavings || 0)}</span></div>
        <div class="row between small"><span class="muted">Starting balances as of</span><span>${esc(prettyDate(db.settings.openingDate || today()))}</span></div>
        <div class="btn-row"><button class="btn secondary" data-opening>Starting balances</button><button class="btn secondary" data-newacct>+ Add account</button></div>
      </div>
      <div class="card">
        <h2>Categories</h2>
        <ul class="list">${db.categories.map(c => `
          <li class="tap" data-cat="${esc(c.id)}"><div class="emoji">${c.emoji}</div><div class="grow title">${esc(c.name)}</div><span class="muted">›</span></li>`).join('')}</ul>
        <button class="btn secondary" data-newcat style="margin-top:8px">+ Add category</button>
      </div>
      <div class="card">
        <h2>Backup</h2>
        <p class="small muted" style="margin-top:0">Your data is stored only on this device. Save a backup file regularly (for example to Google Drive) so you don't lose it if you change phones or clear your browser.</p>
        <div class="btn-row"><button class="btn" data-export>Save backup</button><button class="btn secondary" data-import>Restore backup</button></div>
        <input type="file" id="import-file" accept="application/json,.json" hidden>
        <p class="small muted">${db.entries.length} entries · last change ${esc(new Date(db.updatedAt).toLocaleString())}</p>
      </div>
      <div class="card">
        <h2>Install on your phone</h2>
        <p class="small muted" style="margin:0"><b>Android (Chrome):</b> menu ⋮ → <i>Install app</i> or <i>Add to Home screen</i>.<br>
        <b>iPhone (Safari):</b> Share button → <i>Add to Home Screen</i>.</p>
      </div>
      <div class="card">
        <h2>Danger zone</h2>
        <button class="btn danger" data-wipe>Delete all data</button>
      </div>
      <p class="small muted" style="text-align:center">Expense Manager · v1</p>`;
  },
};

/* ---------------- Sheets (forms) ---------------- */

function openSheet(html, onMount) {
  const s = $('#sheet');
  s.innerHTML = html;
  s.hidden = false; $('#sheet-backdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  onMount && onMount(s);
}
function closeSheet() {
  $('#sheet').hidden = true; $('#sheet-backdrop').hidden = true;
  $('#sheet').innerHTML = '';
  document.body.style.overflow = '';
}

function parseAmount(v) {
  const n = Number(String(v).replace(/[,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

function entryForm(existing, presetType, presetInvestment) {
  const e = existing ? { ...existing } : { type: presetType || 'expense', amount: '', date: today(), categoryId: db.categories[0]?.id, investmentId: presetInvestment || db.investments[0]?.id, note: '' };
  let accId = e.accountId || defaultAccount();
  let fromId = e.fromAccountId || db.accounts[0].id;
  let toId = e.toAccountId || (db.accounts.find(a => a.id !== fromId) || db.accounts[0]).id;
  const accChips = (attr, sel) => `<div class="chips">${db.accounts.map(a => `<button type="button" class="chip ${a.id === sel ? 'active' : ''}" data-${attr}="${esc(a.id)}">${a.emoji} ${esc(a.name)}</button>`).join('')}</div>`;
  const ACC_LABEL = { expense: 'Paid from', income: 'Received in', saving: 'Taken from', withdraw: 'Put into' };
  let type = e.type;
  let catId = e.categoryId || db.categories[0]?.id;

  const draw = s => {
    s.innerHTML = `
      <h3>${existing ? 'Edit entry' : 'New entry'}</h3>
      <div class="seg" style="margin-bottom:12px">
        ${MAIN_TYPES.map(x => `<button type="button" data-type="${x}" class="${type === x ? 'active' : ''}">${ENTRY_TYPES[x].short}</button>`).join('')}
        <button type="button" data-type="more" class="${MORE_TYPES.includes(type) ? 'active' : ''}">Savings…</button>
      </div>
      ${MORE_TYPES.includes(type) ? `<div class="seg" style="margin:-4px 0 12px">
        ${MORE_TYPES.map(x => `<button type="button" data-type="${x}" class="${type === x ? 'active' : ''}">${ENTRY_TYPES[x].short}</button>`).join('')}</div>` : ''}
      <form id="entry-form" autocomplete="off">
        <div class="field"><input class="amount-input" id="f-amount" inputmode="decimal" placeholder="Rs 0" value="${esc(e.amount)}" aria-label="Amount in PKR" required></div>
        ${type === 'expense' ? `<div class="field"><label>Category</label><div class="chips">
          ${db.categories.map(c => `<button type="button" class="chip ${c.id === catId ? 'active' : ''}" data-chip="${esc(c.id)}">${c.emoji} ${esc(c.name)}</button>`).join('')}</div></div>` : ''}
        ${ACCOUNT_TYPES.includes(type) && db.accounts.length > 1 ? `<div class="field"><label>${ACC_LABEL[type]}</label>${accChips('acc', accId)}</div>` : ''}
        ${type === 'transfer' ? `<div class="field"><label>From</label>${accChips('from', fromId)}</div>
          <div class="field"><label>To</label>${accChips('to', toId)}</div>
          <p class="hint">Moving your own money between accounts, e.g. an ATM withdrawal is Bank → Cash. Not counted as spending.</p>` : ''}
        ${type === 'saving' ? '<p class="hint">Money you set aside this period. It is not counted as spending.</p>' : ''}
        ${type === 'withdraw' ? '<p class="hint">Money taken out of savings to spend. It lowers your savings balance.</p>' : ''}
        ${type === 'invest' ? (db.investments.length ? `<div class="field"><label>Investment</label><select id="f-inv">
          ${db.investments.map(i => `<option value="${esc(i.id)}" ${i.id === e.investmentId ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}</select></div>
          <p class="hint">Moves money from your savings balance into this investment.</p>`
          : '<p class="hint">Add an investment first on the Savings tab.</p>') : ''}
        <div class="field"><label for="f-date">Date</label><input type="date" id="f-date" value="${esc(e.date)}" required></div>
        <div class="field"><label for="f-note">Note (optional)</label><input id="f-note" value="${esc(e.note)}" placeholder="e.g. Imtiaz weekly shopping" maxlength="120"></div>
        <button class="btn" type="submit">${existing ? 'Save changes' : 'Add'}</button>
        <div class="btn-row">
          ${existing ? '<button type="button" class="btn danger" data-del>Delete</button>' : ''}
          <button type="button" class="btn secondary" data-close>Cancel</button>
        </div>
      </form>`;
  };

  openSheet('', s => {
    draw(s);
    const amt = () => s.querySelector('#f-amount');
    if (!existing) setTimeout(() => amt()?.focus(), 50);

    s.onclick = ev => {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.type) {
        const keep = { amount: amt().value, date: s.querySelector('#f-date').value, note: s.querySelector('#f-note').value };
        if (b.dataset.type === 'more') { if (!MORE_TYPES.includes(type)) type = 'saving'; }
        else type = b.dataset.type;
        Object.assign(e, keep);
        draw(s);
      } else if (b.dataset.acc || b.dataset.from || b.dataset.to) {
        const [attr, val] = b.dataset.acc ? ['acc', b.dataset.acc] : b.dataset.from ? ['from', b.dataset.from] : ['to', b.dataset.to];
        if (attr === 'acc') accId = val; else if (attr === 'from') fromId = val; else toId = val;
        s.querySelectorAll(`[data-${attr}]`).forEach(c => c.classList.toggle('active', c.dataset[attr] === val));
      } else if (b.dataset.chip) {
        catId = b.dataset.chip;
        s.querySelectorAll('[data-chip]').forEach(c => c.classList.toggle('active', c.dataset.chip === catId));
      } else if ('del' in b.dataset) {
        if (confirm('Delete this entry?')) {
          db.entries = db.entries.filter(x => x.id !== existing.id);
          persist(); closeSheet(); render(); toast('Entry deleted');
        }
      } else if ('close' in b.dataset) closeSheet();
    };
    s.onsubmit = ev => {
      ev.preventDefault();
      const amount = parseAmount(amt().value);
      if (!amount) { toast('Enter an amount'); amt().focus(); return; }
      const date = s.querySelector('#f-date').value || today();
      const rec = {
        id: existing?.id || uid(), type, amount, date,
        note: s.querySelector('#f-note').value.trim(),
        createdAt: existing?.createdAt || new Date().toISOString(),
      };
      if (type === 'expense') rec.categoryId = catId;
      if (ACCOUNT_TYPES.includes(type)) { rec.accountId = accId; db.settings.lastAccount = accId; }
      if (type === 'transfer') {
        if (db.accounts.length < 2) { toast('Add a second account in Settings first'); return; }
        if (fromId === toId) { toast('Choose two different accounts'); return; }
        Object.assign(rec, { fromAccountId: fromId, toAccountId: toId });
      }
      if (type === 'invest') {
        const sel = s.querySelector('#f-inv');
        if (!sel) { toast('Add an investment first'); return; }
        rec.investmentId = sel.value;
      }
      if (existing) db.entries = db.entries.map(x => (x.id === existing.id ? rec : x));
      else db.entries.push(rec);
      persist(); closeSheet(); render();
      toast(existing ? 'Saved' : `${ENTRY_TYPES[type].short} added: ${money(amount)}`);
    };
  });
}

function investmentForm(existing) {
  openSheet(`
    <h3>${existing ? 'Edit investment' : 'New investment'}</h3>
    <form id="inv-form">
      <div class="field"><label for="i-name">Name</label><input id="i-name" required maxlength="60" value="${esc(existing?.name)}" placeholder="e.g. Meezan mutual fund"></div>
      <div class="field"><label for="i-kind">Type</label><select id="i-kind">${INVESTMENT_KINDS.map(k => `<option ${existing?.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
      ${existing ? '' : `<div class="field"><label for="i-amt">Amount moved from savings now (optional)</label><input id="i-amt" inputmode="decimal" placeholder="Rs 0"></div>`}
      <button class="btn" type="submit">${existing ? 'Save' : 'Add investment'}</button>
      <div class="btn-row"><button type="button" class="btn secondary" data-close>Cancel</button></div>
    </form>`, s => {
    s.onclick = ev => { if (ev.target.closest('[data-close]')) closeSheet(); };
    s.onsubmit = ev => {
      ev.preventDefault();
      const name = s.querySelector('#i-name').value.trim();
      if (!name) return;
      const kind = s.querySelector('#i-kind').value;
      if (existing) Object.assign(existing, { name, kind });
      else {
        const inv = { id: uid(), name, kind, createdAt: new Date().toISOString() };
        db.investments.push(inv);
        const amount = parseAmount(s.querySelector('#i-amt').value);
        if (amount) db.entries.push({ id: uid(), type: 'invest', amount, date: today(), investmentId: inv.id, note: '', createdAt: new Date().toISOString() });
      }
      persist(); closeSheet(); render(); toast('Saved');
    };
  });
}

function investmentDetail(id) {
  const inv = db.investments.find(i => i.id === id);
  if (!inv) return;
  const s = investmentSummary(inv);
  const contributions = db.entries.filter(e => e.type === 'invest' && e.investmentId === id).sort((a, b) => b.date.localeCompare(a.date));
  const history = [
    ...contributions.map(e => ({ date: e.date, html: `<span>Put in</span><span class="amt">${money(e.amount)}</span>`, key: 'e' + e.id })),
    ...s.vals.map(v => ({ date: v.date, html: `<span>Value updated</span><span class="amt">${money(v.value)}</span>`, key: 'v' + v.id, vid: v.id })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  openSheet(`
    <div class="row between"><h3 style="margin:0">${esc(inv.name)}</h3><span class="badge ${s.status}">${STATUS_LABEL[s.status]}</span></div>
    <p class="small muted">${esc(inv.kind)}</p>
    <div class="stats">
      <div class="stat"><div class="label">Put in</div><div class="value">${money(s.invested)}</div></div>
      <div class="stat"><div class="label">Worth now</div><div class="value">${money(s.current)}</div></div>
      <div class="stat"><div class="label">Gain / loss</div><div class="value ${s.gain > 0 ? 'good' : s.gain < 0 ? 'bad' : ''}">${s.gain >= 0 ? '+' : ''}${money(s.gain)}</div></div>
      <div class="stat"><div class="label">Return</div><div class="value ${s.ret > 0 ? 'good' : s.ret < 0 ? 'bad' : ''}">${s.invested ? pct(s.ret) : '–'}</div>
        ${s.lastChange !== null ? `<div class="small muted">${pct(s.lastChange)} since last update</div>` : ''}</div>
    </div>
    <form id="val-form" style="margin-top:14px">
      <div class="row" style="align-items:flex-end">
        <div class="field grow" style="margin:0"><label for="v-amt">Current value today</label><input id="v-amt" inputmode="decimal" placeholder="Rs 0"></div>
        <div class="field" style="margin:0;width:42%"><label for="v-date">As of</label><input type="date" id="v-date" value="${today()}"></div>
      </div>
      <button class="btn" type="submit" style="margin-top:10px">Update value</button>
    </form>
    <div class="btn-row"><button class="btn secondary" data-addto>+ Put in more</button><button class="btn secondary" data-editinv>Rename</button></div>
    <h3 style="margin-top:16px">History</h3>
    ${history.length ? `<ul class="list">${history.map(h => `<li><div class="small muted" style="width:56px">${esc(shortDate(h.date))}</div><div class="grow row between">${h.html}</div>
      ${h.vid ? `<button class="btn small danger" data-delval="${esc(h.vid)}" aria-label="Remove value">✕</button>` : ''}</li>`).join('')}</ul>` : '<div class="empty">Nothing yet.</div>'}
    <div class="btn-row"><button class="btn danger" data-delinv>Delete investment</button><button class="btn secondary" data-close>Close</button></div>
  `, el => {
    el.onclick = ev => {
      const b = ev.target.closest('button');
      if (!b) return;
      if ('close' in b.dataset) closeSheet();
      else if ('addto' in b.dataset) entryForm(null, 'invest', id);
      else if ('editinv' in b.dataset) investmentForm(inv);
      else if (b.dataset.delval) {
        db.valuations = db.valuations.filter(v => v.id !== b.dataset.delval);
        persist(); render(); investmentDetail(id);
      } else if ('delinv' in b.dataset) {
        if (confirm(`Delete "${inv.name}"? Money put into it will return to your savings balance.`)) {
          db.investments = db.investments.filter(i => i.id !== id);
          db.valuations = db.valuations.filter(v => v.investmentId !== id);
          db.entries = db.entries.filter(e => !(e.type === 'invest' && e.investmentId === id));
          persist(); closeSheet(); render(); toast('Investment deleted');
        }
      }
    };
    el.onsubmit = ev => {
      ev.preventDefault();
      const value = parseAmount(el.querySelector('#v-amt').value);
      if (value === null) { toast('Enter the current value'); return; }
      db.valuations.push({ id: uid(), investmentId: id, date: el.querySelector('#v-date').value || today(), value, createdAt: new Date().toISOString() });
      persist(); render(); investmentDetail(id); toast('Value updated');
    };
  });
}

function categoryForm(existing) {
  let color = existing?.color || PALETTE[db.categories.length % PALETTE.length];
  const used = existing ? db.entries.filter(e => e.type === 'expense' && e.categoryId === existing.id).length : 0;
  openSheet(`
    <h3>${existing ? 'Edit category' : 'New category'}</h3>
    <form>
      <div class="row">
        <div class="field" style="width:80px"><label for="c-emoji">Icon</label><input id="c-emoji" maxlength="4" value="${esc(existing?.emoji || '🏷️')}" style="text-align:center"></div>
        <div class="field grow"><label for="c-name">Name</label><input id="c-name" required maxlength="40" value="${esc(existing?.name)}" placeholder="e.g. Kids"></div>
      </div>
      <div class="field"><label>Colour</label><div class="chips">${PALETTE.map(p => `<button type="button" class="chip ${p === color ? 'active' : ''}" data-color="${p}" style="background:${p};width:34px;height:34px;padding:0;${p === color ? 'outline:3px solid var(--text);' : ''}" aria-label="Colour ${p}"></button>`).join('')}</div></div>
      <button class="btn" type="submit">Save</button>
      <div class="btn-row">
        ${existing ? `<button type="button" class="btn danger" data-delcat>Delete</button>` : ''}
        <button type="button" class="btn secondary" data-close>Cancel</button>
      </div>
      ${existing && used ? `<p class="small muted">${used} expense(s) use this category. Deleting it moves them to "Other".</p>` : ''}
    </form>`, s => {
    s.onclick = ev => {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.color) {
        color = b.dataset.color;
        s.querySelectorAll('[data-color]').forEach(c => { const on = c.dataset.color === color; c.classList.toggle('active', on); c.style.outline = on ? '3px solid var(--text)' : ''; });
      } else if ('close' in b.dataset) closeSheet();
      else if ('delcat' in b.dataset) {
        if (db.categories.length <= 1) { toast('Keep at least one category'); return; }
        if (!confirm(`Delete "${existing.name}"?`)) return;
        db.categories = db.categories.filter(c => c.id !== existing.id);
        if (used) {
          let other = db.categories.find(c => c.id === 'other');
          if (!other) { other = { id: 'other', name: 'Other', emoji: '📦', color: '#7a7f8a' }; db.categories.push(other); }
          db.entries.forEach(e => { if (e.type === 'expense' && e.categoryId === existing.id) e.categoryId = other.id; });
        }
        persist(); closeSheet(); render(); toast('Category deleted');
      }
    };
    s.onsubmit = ev => {
      ev.preventDefault();
      const name = s.querySelector('#c-name').value.trim();
      if (!name) return;
      const emoji = s.querySelector('#c-emoji').value.trim() || '🏷️';
      if (existing) Object.assign(existing, { name, emoji, color });
      else db.categories.push({ id: uid(), name, emoji, color });
      persist(); closeSheet(); render(); toast('Saved');
    };
  });
}

function openingForm(firstRun) {
  const st = db.settings;
  openSheet(`
    <h3>${firstRun ? 'Welcome! Set your starting balance' : 'Starting balance'}</h3>
    <p class="hint" style="margin-top:0">Enter what you have right now in each place. Every entry you add afterwards (income, expense, ATM withdrawal, savings) updates these balances.</p>
    <form>
      ${db.accounts.map(a => `<div class="field"><label for="o-${esc(a.id)}">${a.emoji} ${esc(a.name)}${a.id === 'cash' ? ' (money in your wallet / at home)' : a.id === 'bank' ? ' (bank account balance)' : ''}</label>
        <input id="o-${esc(a.id)}" data-open="${esc(a.id)}" inputmode="decimal" placeholder="Rs 0" value="${a.opening || ''}"></div>`).join('')}
      <div class="field"><label for="o-sav">Savings you already have (not yet invested)</label><input id="o-sav" inputmode="decimal" placeholder="Rs 0" value="${st.openingSavings || ''}"></div>
      <div class="field"><label for="o-date">As of date</label><input type="date" id="o-date" value="${esc(st.openingDate || today())}"></div>
      <button class="btn" type="submit">Save</button>
      <div class="btn-row"><button type="button" class="btn secondary" data-close>${firstRun ? 'Skip for now' : 'Cancel'}</button></div>
    </form>`, s => {
    s.onclick = ev => { if (ev.target.closest('[data-close]')) { if (firstRun) { st.setupDone = true; persist(); } closeSheet(); } };
    s.onsubmit = ev => {
      ev.preventDefault();
      const read = id => { const v = s.querySelector(id).value.trim(); return v === '' ? 0 : Number(v.replace(/[,\s]/g, '')); };
      const sav = read('#o-sav');
      const opens = db.accounts.map(a => [a, read('#o-' + CSS.escape(a.id))]);
      if (!Number.isFinite(sav) || sav < 0 || opens.some(([, v]) => !Number.isFinite(v))) { toast('Check the amounts'); return; }
      opens.forEach(([a, v]) => (a.opening = v));
      Object.assign(st, { openingSavings: sav, openingDate: s.querySelector('#o-date').value || today(), setupDone: true });
      persist(); closeSheet(); render(); toast('Starting balance saved');
    };
  });
}

function accountForm(existing) {
  const used = existing ? db.entries.filter(e => e.accountId === existing.id || e.fromAccountId === existing.id || e.toAccountId === existing.id).length : 0;
  openSheet(`
    <h3>${existing ? 'Edit account' : 'New account'}</h3>
    <form>
      <div class="row">
        <div class="field" style="width:80px"><label for="a-emoji">Icon</label><input id="a-emoji" maxlength="4" value="${esc(existing?.emoji || '💳')}" style="text-align:center"></div>
        <div class="field grow"><label for="a-name">Name</label><input id="a-name" required maxlength="30" value="${esc(existing?.name)}" placeholder="e.g. JazzCash, 2nd bank"></div>
      </div>
      <div class="field"><label for="a-open">Starting balance</label><input id="a-open" inputmode="decimal" placeholder="Rs 0" value="${existing?.opening || ''}"></div>
      <button class="btn" type="submit">Save</button>
      <div class="btn-row">
        ${existing ? '<button type="button" class="btn danger" data-delacct>Delete</button>' : ''}
        <button type="button" class="btn secondary" data-close>Cancel</button>
      </div>
      ${existing && used ? `<p class="small muted">${used} entries use this account, so it can't be deleted. You can rename it.</p>` : ''}
    </form>`, s => {
    s.onclick = ev => {
      const b = ev.target.closest('button');
      if (!b) return;
      if ('close' in b.dataset) closeSheet();
      else if ('delacct' in b.dataset) {
        if (used) { toast('This account has entries'); return; }
        if (db.accounts.length <= 1) { toast('Keep at least one account'); return; }
        if (!confirm(`Delete "${existing.name}"?`)) return;
        db.accounts = db.accounts.filter(a => a.id !== existing.id);
        persist(); closeSheet(); render(); toast('Account deleted');
      }
    };
    s.onsubmit = ev => {
      ev.preventDefault();
      const name = s.querySelector('#a-name').value.trim();
      if (!name) return;
      const raw = s.querySelector('#a-open').value.trim();
      const opening = raw === '' ? 0 : Number(raw.replace(/[,\s]/g, ''));
      if (!Number.isFinite(opening)) { toast('Check the starting balance'); return; }
      const emoji = s.querySelector('#a-emoji').value.trim() || '💳';
      if (existing) Object.assign(existing, { name, emoji, opening });
      else db.accounts.push({ id: uid(), name, emoji, opening });
      persist(); closeSheet(); render(); toast('Saved');
    };
  });
}

/* ---------------- Backup ---------------- */

async function exportBackup() {
  const json = JSON.stringify({ app: 'expense-manager', ...db, exportedAt: new Date().toISOString() }, null, 2);
  const name = `expense-backup-${today()}.json`;
  const file = new File([json], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Expense Manager backup' }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Backup saved');
}

function importBackup(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = Store.normalize(JSON.parse(reader.result));
      if (!confirm(`Restore this backup with ${data.entries.length} entries? This replaces the data on this device.`)) return;
      db = data; persist(); render(); toast('Backup restored');
    } catch (e) { alert('This file is not a valid Expense Manager backup.'); }
  };
  reader.readAsText(file);
}

/* ---------------- Events ---------------- */

document.querySelector('.tabs').addEventListener('click', ev => {
  const b = ev.target.closest('button[data-tab]');
  if (b) { ui.tab = b.dataset.tab; render(); }
});
$('#fab').addEventListener('click', () => entryForm(null, ui.tab === 'invest' ? 'saving' : 'expense'));
$('#sheet-backdrop').addEventListener('click', closeSheet);
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });

$('#view').addEventListener('click', ev => {
  const t = ev.target.closest('[data-edit],[data-go],[data-hist],[data-rep],[data-kind],[data-inv],[data-newinv],[data-add],[data-cat],[data-newcat],[data-export],[data-import],[data-wipe],[data-opening],[data-acct],[data-newacct]');
  if (!t) return;
  const d = t.dataset;
  if (d.edit) entryForm(db.entries.find(e => e.id === d.edit));
  else if (d.go) { ui.tab = d.go; render(); }
  else if (d.hist) { ui.historyAnchor = shiftAnchor('month', ui.historyAnchor, Number(d.hist)); render(); }
  else if (d.rep) { ui.reportAnchor = shiftAnchor(ui.reportKind, ui.reportAnchor, Number(d.rep)); render(); }
  else if (d.kind) { ui.reportKind = d.kind; ui.reportAnchor = new Date(); render(); }
  else if (d.inv) investmentDetail(d.inv);
  else if ('newinv' in d) investmentForm();
  else if (d.add) entryForm(null, d.add);
  else if (d.cat) categoryForm(db.categories.find(c => c.id === d.cat));
  else if ('newcat' in d) categoryForm();
  else if ('opening' in d) openingForm();
  else if (d.acct) accountForm(db.accounts.find(a => a.id === d.acct));
  else if ('newacct' in d) accountForm();
  else if ('export' in d) exportBackup();
  else if ('import' in d) $('#import-file').click();
  else if ('wipe' in d) {
    if (confirm('Delete ALL entries, investments and categories on this device? Save a backup first if unsure.') && confirm('Are you really sure? This cannot be undone.')) {
      db = Store.empty(); persist(); render(); toast('All data deleted');
    }
  }
});
$('#view').addEventListener('change', ev => {
  if (ev.target.id === 'import-file' && ev.target.files[0]) { importBackup(ev.target.files[0]); ev.target.value = ''; }
});

/* ---------------- Start ---------------- */

render();
if (!db.settings.setupDone && db.entries.length === 0) openingForm(true);

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW failed', err)));
}
