'use strict';
/* ---------------- Advisor ----------------
   Suggestions worked out on the phone from the saved entries: what to look at first, why, and one button that does it.
   Nothing is sent anywhere, no product is ever named, and nothing changes until the person taps a button.

   "Usual" is the middle value of the last 3 full months with entries, so one large bill does not distort it.
   With only 1 or 2 full months, the latest one is used and called by its name. Recurring bills and zakat are
   left out when looking for overspending, because they are planned.

   A check in ADVICE_CHECKS takes adviceFigures() and returns a list of suggestions:
     { key: what it is about, also used to hide it; month: only this month's case is hidden, not the next one;
       rank: 1 money may run short, 2 overspending, 3 savings, 4 worth doing; size: rupees at stake, for the order;
       emoji, title(amt), text(amt): HTML; amt writes a balance so that it follows the eye;
       why, can: [[title, small text]] for its sheet, as functions of amt; bars: [[label, value]], the last one is now;
       act: { label, run }; planned: it can be marked as planned }
   db.advice = { hidden: [{ key, until }] }, where until is a date or '' for good. Its settings are in advisor-settings.js.
   Loaded before app.js, so nothing here may use app.js until something is called. */

const ADVICE_CHECKS = [];  // see above
const ADVICE_GOOD = [];    // functions of adviceFigures(): [{ emoji, title, text }] for "Going well"
const ADVICE_SETUP = [];   // functions of adviceFigures(): [{ emoji, title, text, attr }], shown before the first full month
const ADVICE_MOST = 5;
const ADVICE_TAGS = { 1: ['losing', 'Act now'], 2: ['losing', 'Act now'], 3: ['stagnant', 'Plan for it'], 4: ['new', 'When you can'] };
const RISE_SHARE = 0.2, RISE_OF_INCOME = 0.02;   // how far above usual a category must be
const SAFE_MONTHS = 3;                           // months of spending the accounts should cover, unless changed in its settings
const MANY_SMALL = 15, SMALL_OF_INCOME = 0.05;   // how many small purchases, and what share of income, are worth a mention
const EARLY_DAYS = 7;                            // the start of a month, when the month before is still worth looking at

/** Checks the saved or imported part of the advisor, like the rest of sanitize() in app.js. */
function cleanAdvice(a) {
  const out = { hidden: [] };
  if (!isObj(a)) return out;
  Object.assign(out, cleanAdviceSettings(a));
  for (const h of list(a.hidden).slice(0, 300)) {
    const key = txt(h.key, 120);
    if (key && (h.until === '' || isValidDate(h.until)) && !out.hidden.some(x => x.key === key)) out.hidden.push({ key, until: h.until });
  }
  return out;
}

/* ---------------- Figures ---------------- */

const middle = values => { const s = [...values].sort((a, b) => a - b), n = s.length; return !n ? 0 : n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
/** A limit people would choose: to the nearest 500, or 100 for small amounts. */
const roundLimit = n => { const step = n < 5000 ? 100 : 500; return Math.max(step, Math.round(n / step) * step); };
const monthName = ym => MONTHS_FULL[Number(ym.slice(5)) - 1];
const isPlannedCost = e => !!(e.recurringId || e.zakatFor);

/** Everything the checks need, from one pass over the entries. */
function adviceFigures() {
  const now = today().slice(0, 7), oldest = addMonths(now, -4), months = new Map(), start = trackingStart();
  for (const e of db.entries) {
    const ym = e.date.slice(0, 7); if (ym < oldest || ym > now) continue;
    if (!months.has(ym)) months.set(ym, []);
    months.get(ym).push(e);
  }
  const cache = new Map();
  const month = ym => {
    if (cache.has(ym)) return cache.get(ym);
    const entries = months.get(ym) || [], cats = new Map(), free = new Map(); // free: without the recurring bills
    for (const e of entries) if (e.type === 'expense') {
      cats.set(e.categoryId, (cats.get(e.categoryId) || 0) + e.amount);
      if (!isPlannedCost(e)) free.set(e.categoryId, (free.get(e.categoryId) || 0) + e.amount);
    }
    const m = { ym, entries, ...flows(entries), cats, free };
    cache.set(ym, m); return m;
  };
  /** What is usual just before `ym`: 3 full months, or the latest one, or null. */
  const usualBefore = ym => {
    const full = [1, 2, 3].map(n => addMonths(ym, -n)).filter(x => x + '-01' >= start && month(x).spent > 0);
    if (!full.length) return null;
    const used = full.length === 3 ? full : full.slice(0, 1), of = f => middle(used.map(x => f(month(x))));
    return { months: full, three: full.length === 3, of, income: of(m => m.income), spent: of(m => m.spent), saved: of(m => m.saved),
      free: id => of(m => m.free.get(id) || 0),
      words: full.length === 3 ? { above: 'above usual', was: 'You usually spend' } : { above: `more than in ${monthName(full[0])}`, was: `In ${monthName(full[0])} you spent` } };
  };
  const day = Number(today().slice(8)), days = daysIn(monthRange(now));
  return { now, last: addMonths(now, -1), start, month, usualBefore, usual: usualBefore(now), day, days, daysLeft: days - day + 1,
    money: sum(moneyAccounts(), a => accountBalance(a.id)) };
}

/* ---------------- Spending checks ---------------- */

function setLimit(categoryId, amount) {
  const before = db.budgets.limits.map(l => ({ ...l })), l = db.budgets.limits.find(x => x.categoryId === categoryId);
  if (l) l.amount = amount; else db.budgets.limits.push({ categoryId, amount });
  persist(); closeSheet(); render();
  toast(`Limit of ${money(amount)} set`, () => { db.budgets.limits = before; persist(); return 'Limit removed'; });
}

/** What the everyday entries of a category have in common: mostly at the weekend, or one large one. */
function spendingPattern(items) {
  const total = sum(items), weekend = items.filter(e => [0, 5, 6].includes(parseDate(e.date).getDay())), top = items.reduce((a, b) => (b.amount > a.amount ? b : a));
  if (items.length > 1 && top.amount >= total / 2) return [`One entry was ${money(top.amount)}`, `${esc((top.note || '').trim() || catById(top.categoryId).name)}, ${esc(shortDate(top.date))}`];
  if (items.length >= 4 && weekend.length >= items.length * 0.6) return [`${weekend.length} of ${items.length} were on Friday to Sunday`, `Together ${money(sum(weekend))}`];
  return [`${items.length} ${items.length === 1 ? 'entry' : 'entries'}, ${money(total / items.length)} on average`, `The largest was ${money(top.amount)}`];
}

// A category well above usual. One with a limit is left to the budget check.
ADVICE_CHECKS.push(x => {
  const found = [], seen = new Set();
  for (const ym of x.day <= EARLY_DAYS ? [x.now, x.last] : [x.now]) {
    const u = x.usualBefore(ym); if (!u) continue;
    const m = x.month(ym), limits = new Set(liveLimits().map(l => l.categoryId));
    for (const [id, spent] of m.free) {
      const usual = u.free(id), more = spent - usual, cat = db.categories.find(c => c.id === id);
      if (!cat || !usual || seen.has(id) || limits.has(id) || more < usual * RISE_SHARE || more < u.income * RISE_OF_INCOME) continue;
      seen.add(id);
      const items = m.entries.filter(e => e.type === 'expense' && e.categoryId === id && !isPlannedCost(e)), limit = roundLimit(usual), fewer = Math.ceil(more / (spent / items.length));
      const shown = [...u.months].reverse().map(y => [MONTHS[Number(y.slice(5)) - 1], x.month(y).free.get(id) || 0]);
      found.push({ key: `rise:${id}`, month: ym, rank: 2, size: more, emoji: cat.emoji, name: cat.name, planned: true,
        title: () => `${esc(cat.name)} is ${money(more)} ${u.words.above}`, text: () => `${money(spent)} ${ym === x.now ? 'this month' : `in ${monthName(ym)}`}. ${u.words.was} ${money(usual)}.`,
        bars: [...shown, [MONTHS[Number(ym.slice(5)) - 1], spent]],
        why: () => [spendingPattern(items)],
        can: () => [[`Go back to ${money(usual)} a month`, `Keeps ${money(more)} each month, compared with ${ym === x.now ? 'this one' : monthName(ym)}`],
          ...(items.length >= 4 && fewer < items.length ? [[`That is about ${fewer} fewer ${fewer === 1 ? 'purchase' : 'purchases'}`, `One costs you ${money(spent / items.length)} on average`]] : [])],
        act: { label: `Set a limit of ${money(limit)} a month`, run: () => setLimit(id, limit) } });
    }
  }
  return found;
});

// A budget that is used up, or will be before the month ends. Bills are counted once, the rest at the pace so far.
ADVICE_CHECKS.push(x => budgetStatus(x.now).limits.flatMap(l => {
  const m = x.month(x.now), free = m.free.get(l.id) || 0, bills = l.spent - free, end = bills + (free / x.day) * x.days;
  const over = l.left < 0;
  if (!over && (x.day < 5 || x.daysLeft < 2 || l.used < 0.5 || end <= l.limit * 1.05)) return [];
  const lasts = Math.max(1, Math.floor(l.left / (free / x.day)));
  return [{ key: `budget:${l.id}`, month: x.now, rank: 2, size: over ? -l.left : end - l.limit, emoji: l.cat.emoji, name: l.cat.name, planned: true,
    title: () => (over ? `${esc(l.cat.name)} is ${money(-l.left)} over its limit` : `Your ${esc(l.cat.name)} budget may run out early`),
    text: () => (over ? `${money(l.spent)} spent of ${money(l.limit)}.` : `${money(l.left)} is left for ${x.daysLeft} days.`),
    why: () => (over ? [[`${money(l.spent)} of ${money(l.limit)} is spent`, `${x.daysLeft} ${x.daysLeft === 1 ? 'day is' : 'days are'} left in ${monthName(x.now)}`]]
      : [[`At this pace it lasts about ${lasts} more ${lasts === 1 ? 'day' : 'days'}`, `So far you spent ${money(free / x.day)} a day`]]),
    can: () => (over ? [['Wait with the rest until next month', 'The limit starts again on the 1st'], ['Or change the limit', 'If it is too low for a normal month']]
      : [[`Keep to ${money(l.left / x.daysLeft)} a day`, `Then it lasts until the end of ${monthName(x.now)}`]]),
    act: { label: 'See these expenses', run: () => fromAdvice(() => spendDetail({ by: 'cat', key: l.id, kind: 'month', anchor: new Date() })) } }];
}));

// Many small purchases that add up.
ADVICE_CHECKS.push(x => {
  if (!x.usual?.income) return [];
  const small = Math.max(500, Math.round(x.usual.income * 0.005 / 100) * 100), cats = x.month(x.now);
  const items = cats.entries.filter(e => e.type === 'expense' && !isPlannedCost(e) && e.amount <= small), total = sum(items);
  if (items.length < MANY_SMALL || total < x.usual.income * SMALL_OF_INCOME) return [];
  const top = byCategory(items);
  return [{ key: 'small', month: x.now, rank: 2, size: total, emoji: '🧾', name: 'Small purchases', planned: true,
    title: () => `Small purchases add up to ${money(total)}`, text: () => `${items.length} of up to ${money(small)} each this month.`,
    why: () => top.slice(0, 3).map(c => [`${esc(c.cat.name)}: ${money(c.amount)}`, `${items.filter(e => e.categoryId === c.id).length} small purchases`]),
    can: () => [['Buy these together once a week', 'It is easier to see what they cost'], [`Or set a limit for ${esc(top[0].cat.name)}`, 'The app then warns you before you go over it']],
    act: { label: 'Open budgets', run: () => adviceToPage('budgets') } }];
});

/** The categories that grew most between two months, as lines for a sheet. */
const changedMost = (from, to) => [...to.cats].map(([id, v]) => ({ cat: catById(id), more: v - (from.cats.get(id) || 0) })).filter(c => c.more >= 1).sort((a, b) => b.more - a.more).slice(0, 3);

// Spending more than the income, or saving less three months in a row.
ADVICE_CHECKS.push(x => {
  const now = x.month(x.now), last = x.month(x.last), full = x.usual?.months || [], lastFull = full.includes(x.last);
  const budgetsButton = { label: 'Open budgets', run: () => adviceToPage('budgets') };
  const grew = (a, b) => changedMost(a, b).map(c => [`${esc(c.cat.name)}: ${money(c.more)} more`, `than in ${monthName(a.ym)}`]);
  const found = [];
  const m = now.income > 0 && now.spent > now.income ? now : lastFull && last.income > 0 && last.spent > last.income && x.day <= EARLY_DAYS ? last : null;
  if (m) {
    const before = x.month(addMonths(m.ym, -1)), lines = before.spent && before.ym + '-01' >= x.start ? grew(before, m) : [];
    found.push({ key: 'overspent', month: m.ym, rank: 1, size: m.spent - m.income, emoji: '⚠️', name: 'Spending and income', planned: true,
      title: () => `You spent ${money(m.spent - m.income)} more than you earned`, text: () => `${money(m.spent)} spent and ${money(m.income)} earned ${m === now ? 'this month' : `in ${monthName(m.ym)}`}.`,
      why: () => (lines.length ? lines : byCategory(m.entries).slice(0, 3).map(c => [`${esc(c.cat.name)}: ${money(c.amount)}`, `${Math.round((c.amount / m.spent) * 100)}% of spending`])),
      can: () => [['Put off what can wait until the next income', 'Start with the areas above'], ['Set limits for those areas', 'The app then warns you before you go over']], act: budgetsButton });
  }
  const [a, b, c] = full.map(x.month).reverse(), rate = f => f.saved / f.income;
  if (!m && c && a.income && b.income && c.income && rate(a) > rate(b) && rate(b) > rate(c) && rate(a) - rate(c) >= 0.05) found.push({
    key: 'savingless', month: x.now, rank: 2, size: a.saved - c.saved, emoji: '📉', name: 'Your savings',
    title: () => 'You are saving less every month', text: () => `${Math.round(rate(a) * 100)}% of your income in ${monthName(a.ym)}, ${Math.round(rate(b) * 100)}% in ${monthName(b.ym)} and ${Math.round(rate(c) * 100)}% in ${monthName(c.ym)}.`,
    why: () => { const lines = grew(a, c); return lines.length ? lines : [['Your income was lower', `${money(c.income)} in ${monthName(c.ym)}, ${money(a.income)} in ${monthName(a.ym)}`]]; },
    can: () => [['Set limits for the areas that grew', 'Start with the first one'], ['Decide first how much to save', 'Then spend what is left']], act: budgetsButton });
  return found;
});

/* ---------------- Safety checks ---------------- */

/** What must be paid before the next income, soonest first, or null when the next income is not known. */
function dueBeforeIncome() {
  const active = activeRecurring(), incomes = active.filter(r => recurKind(r).id === 'income').map(r => r.next).sort();
  let next = incomes[0], known = true;
  if (!next) { // no recurring income: expect the salary on the same day as last time
    const pay = sortNewest(db.entries.filter(e => e.type === 'income' && e.source === 'salary'))[0]; if (!pay) return null;
    const d = parseDate(pay.date); next = dayInMonth(d.getFullYear(), d.getMonth() + 1, d.getDate()); known = false;
  }
  if (next <= today() || daysUntil(next) > 45) return null;
  const dues = [];
  for (const r of active.filter(recurOut)) for (let d = r.next, i = 0; d < next && i < Math.min(60, timesLeft(r)); d = nextAfter(r, d), i++) dues.push({ name: r.name, date: d, amount: expectedAmount(r) });
  for (const a of cards()) { const b = cardBill(a); if (b.left > 0.5 && b.payBy < next) dues.push({ name: `${a.name} bill`, date: b.payBy, amount: b.left }); }
  for (const { p, s } of lenders()) if (s.owed > 0.5 && s.payBy && s.payBy < next) dues.push({ name: `Pay back ${p.name}`, date: s.payBy, amount: s.owed });
  return { next, known, dues: dues.sort((a, b) => a.date.localeCompare(b.date)) };
}

ADVICE_CHECKS.push(x => {
  const d = dueBeforeIncome(); if (!d) return [];
  const total = sum(d.dues), short = total - x.money; if (short < 1) return [];
  let left = x.money; const first = d.dues.find(i => (left -= i.amount) < 0);
  return [{ key: 'short', month: x.now, rank: 1, size: short, emoji: '⏰', name: 'Before your next income',
    title: amt => `You may be ${amt(short)} short before your next income`, text: () => `${esc(first.name)} on ${esc(shortDate(first.date))} is the first that would not be covered.`,
    why: amt => [[`${money(total)} is due before ${esc(shortDate(d.next))}`, d.known ? 'The day of your next recurring income' : 'About when your salary came last month'], [`You have ${amt(x.money)} now`, 'In all your accounts and cash']],
    can: () => [['Keep other spending low until then', 'Everyday spending is not counted in this'], [`Ask to pay ${esc(first.name)} later`, 'Or move money in before that day']],
    act: { label: 'See recurring entries', run: () => adviceToPage('recurring') } }];
});

ADVICE_CHECKS.push(x => {
  const u = x.usual; if (!u) return [];
  const safe = safeMonths(), want = safe * u.spent, missing = want - x.money; if (missing < 1) return [];
  const covers = Math.max(0, Math.floor((x.money / u.spent) * 10) / 10), monthly = u.saved > 0 ? roundLimit(Math.min(u.saved, missing)) : 0, need = monthly ? Math.ceil(missing / monthly) : 0;
  const has = monthly > 0 && db.budgets.target >= monthly;
  return [{ key: 'cushion', rank: 3, size: missing, emoji: '🛟', name: 'Safety money',
    title: () => `Your accounts would cover ${covers} ${covers === 1 ? 'month' : 'months'}`, text: () => `Aim for ${safe} ${safe === 1 ? 'month' : 'months'} of spending, for a lost income or a sudden bill.`,
    why: amt => [[`${safe} ${safe === 1 ? 'month' : 'months'} of spending is ${money(want)}`, `Based on ${money(u.spent)} a month`], [`You have ${amt(x.money)}`, 'Investments are not counted, as selling them can take time']],
    can: amt => (monthly ? [[`Keep ${money(monthly)} a month in your accounts`, `You would be there in about ${need} ${need === 1 ? 'month' : 'months'}`], ['Do this before investing more', `${amt(missing)} is still missing`]]
      : [['Free some money first', 'Nothing was left over in a usual month'], ['Look at your largest areas', 'A small cut there helps most']]),
    act: monthly && !has ? { label: `Aim to save ${money(monthly)} a month`, run: () => setTarget(monthly) } : { label: 'Open budgets', run: () => adviceToPage('budgets') } }];
});

function setTarget(amount) {
  const before = db.budgets.target;
  db.budgets.target = amount; persist(); closeSheet(); render();
  toast(`Savings target: ${money(amount)} a month`, () => { db.budgets.target = before; persist(); return 'Put back'; });
}

/* ---------------- Going well, and what to set up first ---------------- */

ADVICE_GOOD.push(x => {
  const out = [], m = x.usual?.months.includes(x.last) ? x.month(x.last) : null, share = m && m.income > 0 ? m.saved / m.income : 0;
  if (share >= 0.1) out.push({ emoji: '🌱', title: `You saved ${Math.round(share * 100)}% of your income`, text: `${money(m.saved)} in ${monthName(m.ym)}` });
  const limits = budgetStatus(x.now).limits;
  if (limits.length && x.day > EARLY_DAYS && limits.every(l => l.left >= 0)) out.push({ emoji: '🎯', title: limits.length === 1 ? 'You are within your limit' : `You are within all ${limits.length} limits`, text: `So far in ${monthName(x.now)}` });
  const u = m && x.usualBefore(x.last);
  const less = u ? db.categories.map(c => ({ c, less: u.free(c.id) - (m.free.get(c.id) || 0), usual: u.free(c.id) })).filter(i => i.less >= i.usual * RISE_SHARE && i.less >= u.income * RISE_OF_INCOME && i.less > 0).sort((a, b) => b.less - a.less)[0] : null;
  if (less) out.push({ emoji: less.c.emoji, title: `${esc(less.c.name)} cost ${money(less.less)} less`, text: `In ${monthName(m.ym)}, compared with ${u.three ? 'usual' : monthName(u.months[0])}` });
  return out;
});
ADVICE_SETUP.push(() => [
  ...(activeRecurring().length ? [] : [{ emoji: '🔁', title: 'Add your monthly bills and salary', text: 'Then the advisor knows what must be paid, and when', attr: 'data-page="recurring"' }]),
  ...(db.budgets.target > 0 ? [] : [{ emoji: '🎯', title: 'Choose how much to save each month', text: 'You have not set a savings target yet', attr: 'data-page="budgets"' }]),
]);

/* ---------------- Choosing and hiding ---------------- */

const hiddenKey = a => (a.month ? `${a.key}@${a.month}` : a.key);
const isHidden = a => db.advice.hidden.some(h => (h.key === hiddenKey(a) || h.key === a.key) && (h.until === '' || h.until > today()));
const adviceAll = x => ADVICE_CHECKS.flatMap(f => f(x)).sort((a, b) => a.rank - b.rank || b.size - a.size);
const adviceNow = x => adviceAll(x).filter(a => !isHidden(a)).slice(0, ADVICE_MOST);
/** Hides a suggestion, dropping old ones that would show again anyway. Returns how to undo it. */
function hideAdvice(key, until) {
  const before = db.advice.hidden;
  db.advice.hidden = [...before.filter(h => h.key !== key && (h.until === '' || h.until > today())), { key, until }];
  persist(); closeSheet(); render();
  return () => { db.advice.hidden = before; persist(); return 'It is back'; };
}
const nextMonthStart = () => addMonths(today().slice(0, 7), 1) + '-01';

/** Opens something from the sheet of a suggestion, and comes back to that sheet afterwards. */
let openAdvice = null;
function fromAdvice(open) { const key = openAdvice; sheetParent = () => adviceDetail(key); open(); }
/** Closes the sheet, then opens a page. The sheet's own step back must be done first. */
function adviceToPage(page) {
  if (history.state && history.state.sheet) { window.addEventListener('popstate', () => openSettingsPage(page), { once: true }); closeSheet(); }
  else { closeSheet(); openSettingsPage(page); }
}

/* ---------------- Screens ---------------- */

const adviceRow = a => {
  const [cls, tag] = ADVICE_TAGS[a.rank];
  return `<li class="tap" data-advice="${esc(hiddenKey(a))}"><div class="emoji">${esc(a.emoji)}</div>
    <div class="grow"><div class="entry-name">${a.title(secretText)}</div><div class="small muted">${a.text(secretText)}</div><span class="badge ${cls}">${tag}</span></div><span class="muted">›</span></li>`;
};

/** Which suggestions were on the Advisor page when it was last opened. Kept on this phone only, so looking is not a change to back up. */
const AdviceSeen = {
  key: 'expense-manager-advice-seen',
  get() { try { const v = JSON.parse(localStorage.getItem(this.key)); return Array.isArray(v) ? v : []; } catch (e) { return []; } },
  set(keys) { try { localStorage.setItem(this.key, JSON.stringify(keys)); } catch (e) { /* the number stays */ } },
};
/** On Home, next to the balance: opens the advisor, and counts the suggestions not looked at yet. */
function advisorButton() {
  if (!db.entries.length) return '';
  const seen = AdviceSeen.get(), n = adviceNow(adviceFigures()).filter(a => !seen.includes(hiddenKey(a))).length;
  return `<button type="button" id="advisor-btn" data-page="advisor" aria-label="Advisor${n ? `, ${n} new ${n === 1 ? 'suggestion' : 'suggestions'}` : ''}"><i class="ic ic-bulb"></i>${n ? `<span class="count" aria-hidden="true">${n}</span>` : ''}</button>`;
}

const adviceSection = (title, rows) => (rows.length ? `<div class="card section"><h2>${title}</h2><ul class="list">${rows.join('')}</ul></div>` : '');
const plainRow = i => `<li ${i.attr ? `class="tap" ${i.attr}` : ''}><div class="emoji">${esc(i.emoji)}</div><div class="grow"><div class="entry-name">${i.title}</div><div class="small muted">${i.text}</div></div>${i.attr ? '<span class="muted">›</span>' : ''}</li>`;

/** Until there is a full month to compare with. */
function gettingToKnow(x) {
  const ym = x.start.slice(8) === '01' ? x.start.slice(0, 7) : addMonths(x.start.slice(0, 7), 1), first = ym < x.now ? x.now : ym;
  const from = parseDate(x.start < first + '-01' && ym >= x.now ? x.start : first + '-01'), end = monthRange(first).end;
  const all = daysIn({ start: from, end }), done = Math.min(all, daysIn({ start: from, end: addDays(parseDate(today()), 1) }));
  return `<div class="card" id="advisor-early"><h2>Getting to know your spending</h2>
      <p class="small muted" style="margin:0">After your first full month, the advisor compares your spending and makes a plan for you. Keep adding your entries until ${esc(shortDate(isoDate(addDays(end, -1))))}.</p>
      <div class="bar" style="margin-top:12px"><div style="width:${(done / all) * 100}%;background:var(--brand)"></div></div><div class="small muted" style="margin-top:6px">${done} of ${all} days</div></div>`;
}

function advisorPage() {
  const x = adviceFigures(), all = adviceAll(x), found = all.filter(a => !isHidden(a)).slice(0, ADVICE_MOST), hidden = all.filter(isHidden).length;
  const work = found.length ? adviceSection('What to work on', found.map(adviceRow))
    : x.usual ? '<div class="card"><h2>What to work on</h2><div class="empty">Nothing needs your attention now.</div></div>' : '';
  return `<div>${x.usual ? '' : gettingToKnow(x)}${planCard(x)}${work}
      ${x.usual ? '' : adviceSection('What you can do now', ADVICE_SETUP.flatMap(f => f(x)).map(plainRow))}
      ${adviceSection('Going well', ADVICE_GOOD.flatMap(f => f(x)).slice(0, 3).map(plainRow))}
      ${hidden ? `<button class="btn secondary" data-adviceback style="margin-bottom:12px">Show ${hidden} hidden ${hidden === 1 ? 'suggestion' : 'suggestions'}</button>` : ''}
      <div class="card set-card"><ul class="list"><li><button type="button" class="set-row" data-page="advisorset"><span class="emoji">⚙️</span><span class="set-name">Advisor settings</span><span class="set-value">Keep ${safeMonths()} ${safeMonths() === 1 ? 'month' : 'months'}</span><span class="muted">›</span></button></li></ul></div>
      <p class="small muted advisor-note">Worked out on this phone from your own entries. The advisor sends nothing out. Its suggestions are general, so decide what fits you.</p></div>`;
}
function showHiddenAdvice() {
  const before = db.advice.hidden;
  db.advice.hidden = []; persist(); render();
  toast('Hidden suggestions are back', () => { db.advice.hidden = before; persist(); return 'Hidden again'; });
}

function adviceDetail(key, scroll = 0) {
  const a = adviceAll(adviceFigures()).find(i => hiddenKey(i) === key); if (!a) return;
  openAdvice = key;
  const lines = rows => `<ul class="list">${rows.map(([t, s]) => `<li><div class="grow"><div class="entry-name">${t}</div><div class="small muted">${s}</div></div></li>`).join('')}</ul>`;
  const most = a.bars && Math.max(...a.bars.map(b => b[1]));
  openSheet(`${sheetHead(`${esc(a.emoji)} ${esc(a.name)}`, `${a.title(veil)}${a.why(veil).join()}${a.can(veil).join()}`.includes('class="veil"') ? sheetEye() : '')}
    <div class="advice-title">${a.title(veil)}</div><div class="small muted">${a.text(veil)}</div>
    ${a.bars ? `<div class="cmp advice-bars">${a.bars.map(([label, v], i) => `<div class="cmp-col"><div class="cmp-plot"><div class="b ${i === a.bars.length - 1 ? 'now' : ''}" style="height:${most ? (v / most) * 100 : 0}%"></div></div><div class="cmp-label">${esc(label)}</div><div class="cmp-val">${shortMoney(v)}</div></div>`).join('')}</div>` : ''}
    <div class="form-label detail-label">Why you see this</div>${lines(a.why(veil))}
    <div class="form-label detail-label">What you can do</div>${lines(a.can(veil))}
    <div class="btn-row"><button class="btn secondary" data-later>Remind me next month</button><button class="btn secondary" data-never>${a.planned ? 'This was planned' : 'Do not suggest this'}</button></div>
    <div class="sheet-foot"><button class="btn" data-act>${a.act.label}</button></div>`, s => {
    s.scrollTop = scroll;
    openedDetail = () => adviceDetail(key, s.scrollTop);
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if ('close' in b.dataset) closeSheet();
      else if ('act' in b.dataset) a.act.run();
      else if ('later' in b.dataset) toast(`Hidden until ${shortDate(nextMonthStart())}`, hideAdvice(a.key, nextMonthStart()));
      // Something planned is only about this month. Anything else is hidden for good.
      else if ('never' in b.dataset) toast(a.planned ? 'Marked as planned' : 'It will not be suggested again', hideAdvice(a.planned ? key : a.key, ''));
    };
  });
}
