'use strict';
/* ---------------- Monthly budgets and savings target ----------------
   db.budgets = { target, limits: [{ categoryId, amount }] }. The same figures count for every
   calendar month, and nothing is carried over. A limit only warns: an entry can always be added.
   Loaded before app.js, so nothing here may use app.js until something is called. */

const BUDGET_NEAR = 0.8; // share of a limit from which it is shown as nearly used

/** Checks saved or imported budgets, like the rest of sanitize() in app.js. */
function cleanBudgets(b) {
  const out = { target: 0, limits: [] };
  if (!isObj(b)) return out;
  out.target = round2(numIn(b.target, 0, MAX_AMOUNT, 0));
  const seen = new Set();
  for (const l of list(b.limits).slice(0, 500)) {
    const categoryId = txt(l.categoryId, 64), amount = round2(numIn(l.amount, 0, MAX_AMOUNT, 0));
    if (!categoryId || !amount || seen.has(categoryId)) continue;
    seen.add(categoryId); out.limits.push({ categoryId, amount });
  }
  return out;
}

/** Limits of categories that still exist. One of a deleted category stays saved, in case the category is restored. */
const liveLimits = () => db.budgets.limits.filter(l => db.categories.some(c => c.id === l.categoryId));
const hasBudgets = () => db.budgets.target > 0 || liveLimits().length > 0;
const budgetCount = () => liveLimits().length + (db.budgets.target > 0 ? 1 : 0);

const monthRange = ym => periodRange('month', parseDate(ym + '-01'));
const spentOn = (categoryId, r, skipId) => sum(db.entries.filter(e => e.type === 'expense' && e.categoryId === categoryId && e.id !== skipId && inRange(e, r)));

/** Where a month stands: what can still be spent, and each limit, with those over it first. */
function budgetStatus(ym) {
  const r = monthRange(ym), f = flows(db.entries.filter(e => inRange(e, r)));
  let income = f.income, from = '';
  if (!income) { // the salary has not come in yet: go by the month before
    from = addMonths(ym, -1);
    income = byType(db.entries.filter(e => inRange(e, monthRange(from))), 'income');
  }
  const limits = liveLimits().map(l => {
    const spent = spentOn(l.categoryId, r), left = l.amount - spent;
    return { cat: catById(l.categoryId), id: l.categoryId, limit: l.amount, spent, left, used: spent / l.amount,
      state: left < 0 ? 'over' : spent >= l.amount * BUDGET_NEAR ? 'near' : 'ok' };
  }).sort((a, b) => b.used - a.used);
  return { target: db.budgets.target, income, incomeFrom: income ? from : '', noIncome: !income, left: income - db.budgets.target - f.spent, limits };
}

/** The card on Home. Empty until a target or a limit is set. */
function budgetCard() {
  if (!hasBudgets()) return '';
  const ym = today().slice(0, 7), b = budgetStatus(ym);
  const days = daysIn({ start: parseDate(today()), end: monthRange(ym).end }) - 1;
  const month = MONTHS_FULL[Number(ym.slice(5)) - 1];
  let head = '';
  if (b.target && b.noIncome) head = '<p class="hint" style="margin-top:0">Add your income to see what you can still spend.</p>';
  else if (b.target) {
    const over = b.left < 0;
    head = `<div class="budget-left"><div class="small muted">${over ? 'Short of your savings target by' : 'You can still spend'}</div>
        <div class="budget-sum ${over ? 'bad' : ''}">${money(Math.abs(b.left))}</div>
        <div class="small muted">${over ? `Your target is ${money(b.target)}` : `and reach your savings target of ${money(b.target)}`}${b.incomeFrom ? `. Based on your ${esc(monthLabel(b.incomeFrom))} income, as none is recorded this month` : ''}</div></div>`;
  }
  return `<div class="card" id="budget-card">
        <div class="row between"><h2>${esc(month)} budgets</h2><span class="small muted">${days ? `${days} ${days === 1 ? 'day' : 'days'} to go` : 'Last day'}</span></div>
        ${head}
        ${b.limits.length ? `<ul class="list">${b.limits.map(l => `
          <li class="tap" data-spend="cat:${esc(l.id)}" data-period="home"><div class="emoji">${esc(l.cat.emoji)}</div>
            <div class="grow"><div class="row between"><span class="title">${esc(l.cat.name)}</span><span class="amt ${l.state === 'over' ? 'bad' : ''}">${money(Math.abs(l.left))} ${l.state === 'over' ? 'over' : 'left'}</span></div>
            <div class="bar budget-bar ${l.state}"><div style="width:${Math.min(100, l.used * 100)}%"></div></div>
            <div class="small muted">${money(l.spent)} of ${money(l.limit)}</div></div></li>`).join('')}</ul>` : ''}
        <button class="btn secondary" data-budgets>Change budgets</button>
      </div>`;
}

/** Said in the entry form before an expense goes over a limit or close to it. Returns HTML, or '' when there is nothing to say. */
function budgetNote({ categoryId, amount, date, id }) {
  const l = liveLimits().find(x => x.categoryId === categoryId), n = parseAmount(amount);
  if (!l || !n || !isValidDate(date)) return '';
  const ym = date.slice(0, 7), before = l.amount - spentOn(categoryId, monthRange(ym), id), after = before - n;
  const name = esc(catById(categoryId).name), month = esc(MONTHS_FULL[Number(ym.slice(5)) - 1]);
  if (after < 0) return `<div class="callout"><b>This goes ${money(-after)} over your ${name} budget</b>
      <div class="small muted">${before > 0 ? `${money(before)} was left for ${month}.` : `The ${month} budget is already used up.`} You can still add it.</div></div>`;
  if (l.amount - after >= l.amount * BUDGET_NEAR) return `<p class="hint">${money(after)} would be left in your ${name} budget for ${month}.</p>`;
  return '';
}

/** Average spending in a category over the last 3 full months that were tracked, or null. */
function usualSpending(categoryId) {
  const now = today().slice(0, 7), first = trackingStart();
  const months = [1, 2, 3].map(n => addMonths(now, -n)).filter(ym => ym + '-01' >= first);
  return months.length ? sum(months, ym => spentOn(categoryId, monthRange(ym))) / months.length : null;
}

function budgetForm() {
  const now = today().slice(0, 7), last = addMonths(now, -1);
  const incomeOf = ym => byType(db.entries.filter(e => inRange(e, monthRange(ym))), 'income');
  const base = incomeOf(now) ? now : last, income = incomeOf(base);
  const limits = new Map(liveLimits().map(l => [l.categoryId, l.amount]));
  const cats = db.categories.map(c => ({ c, usual: usualSpending(c.id) })).sort((a, b) => (b.usual || 0) - (a.usual || 0));
  openSheet(`<form autocomplete="off" novalidate>
      ${sheetHead('Monthly budgets')}
      <div class="field"><label for="b-target">Save each month</label><input id="b-target" data-money inputmode="decimal" placeholder="No target" value="${db.budgets.target ? numFmt.format(db.budgets.target) : ''}">
        <p class="hint" id="b-share" style="margin:4px 0 0"></p></div>
      <div class="theme-label">Most to spend in a month</div>
      ${cats.map(({ c, usual }) => `<div class="budget-row">
        <div class="grow"><label for="b-${esc(c.id)}" class="title">${esc(c.emoji)} ${esc(c.name)}</label><div class="small muted">${usual === null ? 'No full month yet' : `Usually ${money(usual)}`}</div></div>
        <input id="b-${esc(c.id)}" data-limit="${esc(c.id)}" data-money inputmode="decimal" placeholder="No limit" value="${limits.has(c.id) ? numFmt.format(limits.get(c.id)) : ''}"></div>`).join('')}
      <p class="small muted">"Usually" is your average over the last 3 full months. The same budgets repeat every month until you change them.</p>
      <div class="sheet-foot"><button class="btn" type="submit">Save budgets</button></div>
    </form>`, s => {
    const target = s.querySelector('#b-target');
    const share = () => {
      const n = parseAmount(target.value);
      s.querySelector('#b-share').textContent = !n ? '' : income ? `About ${Math.round((n / income) * 100)}% of your ${monthLabel(base)} income.` : '';
    };
    share(); s.oninput = share;
    s.onclick = ev => { if (ev.target.closest('[data-close]')) askCloseSheet(); };
    s.onsubmit = ev => {
      ev.preventDefault();
      const read = inp => (/^[\s0.,]*$/.test(inp.value) ? 0 : parseAmount(inp.value)); // empty or 0 means none
      const inputs = [target, ...s.querySelectorAll('[data-limit]')], bad = inputs.find(i => read(i) === null);
      if (bad) { toast('Enter a valid amount: digits only'); bad.focus(); return; }
      const hidden = db.budgets.limits.filter(l => !db.categories.some(c => c.id === l.categoryId));
      db.budgets = { target: read(target), limits: [...inputs.slice(1).filter(i => read(i)).map(i => ({ categoryId: i.dataset.limit, amount: read(i) })), ...hidden] };
      persist(); closeSheet(); render(); toast('Budgets saved');
    };
  });
}
