'use strict';
/* ---------------- The advisor's plan for a month ----------------
   Usual income, less the recurring bills of that month and usual everyday spending, is what could be set aside.
   Committee installments and recurring investments are part of what is set aside, as they are in "Saved".
   The plan only becomes the budgets when the person confirms it.
   Loaded before app.js, so nothing here may use app.js until something is called. */

const PLAN_NEXT_FROM = 20; // from this day on, the plan is for the next month

/** Days on which a recurring entry falls in a month. */
function occurrencesIn(r, ym) {
  if (r.every !== 'week') { const d = occurrenceIn(r, ym + '-01'); return d.startsWith(ym) ? 1 : 0; }
  let n = 0;
  for (let d = firstDue(r, ym + '-01'); d.startsWith(ym); d = nextAfter(r, d)) n++;
  return n;
}

/** The plan, or null before the first full month or without income. x: adviceFigures(). */
function monthPlan(x) {
  const u = x.usual; if (!u || !(u.income > 0)) return null;
  const ym = x.day >= PLAN_NEXT_FROM ? addMonths(x.now, 1) : x.now;
  const due = activeRecurring().filter(recurOut).map(r => ({ r, amount: Math.min(occurrencesIn(r, ym), timesLeft(r) + (ym === x.now ? 1 : 0)) * expectedAmount(r), kind: recurKind(r).id }));
  const of = kind => due.filter(d => d.kind === kind), bills = new Map(), usualBills = new Map();
  const add = (map, id, amount) => map.set(id, (map.get(id) || 0) + amount);
  for (const { r, amount } of of('expense')) {
    add(bills, r.categoryId, amount);
    // A yearly bill is not part of a usual month. The others are taken out of it, however they were recorded before.
    if (r.every !== 'year') add(usualBills, r.categoryId, amount);
  }
  const areas = db.categories.map(cat => {
    const usual = u.of(m => m.cats.get(cat.id) || 0), bill = bills.get(cat.id) || 0;
    const everyday = Math.max(0, usual - (usualBills.get(cat.id) || 0));
    return { cat, bill, everyday, limit: bill + everyday > 0 ? roundLimit(bill + everyday) : 0 };
  }).filter(a => a.limit);
  const billed = sum(of('expense'), d => d.amount), everyday = sum(areas, a => a.everyday), left = u.income - billed - everyday;
  const committee = sum(of('committee'), d => d.amount), invest = sum(of('investment'), d => d.amount);
  return { ym, income: u.income, bills: billed, everyday, left, committee, invest, free: left - committee - invest, areas, target: left > 0 ? Math.floor(left / 500) * 500 : 0, three: u.three, from: u.months[0] };
}

/** Whether the budgets already are what the plan says. */
const planInUse = p => db.budgets.target === p.target && liveLimits().length === p.areas.length
  && p.areas.every(a => db.budgets.limits.some(l => l.categoryId === a.cat.id && l.amount === a.limit));

function planCard(x) {
  const p = monthPlan(x);
  if (!p) return x.usual ? '<div class="card" id="plan-card"><h2>Your plan</h2><p class="small muted" style="margin:0">Add your income, and the advisor can plan your month.</p></div>' : '';
  const short = p.left < 0, usual = p.three ? 'usual' : monthName(p.from);
  const row = (cls, name, amount, sub) => `<li><i class="plan-dot ${cls}"></i><div class="grow"><div class="entry-name">${name}</div><div class="small muted">${sub}</div></div><span class="amt">${money(amount)}</span></li>`;
  const aside = [p.committee && `${money(p.committee)} committee`, p.invest && `${money(p.invest)} investments`].filter(Boolean);
  const rest = !aside.length ? 'To keep in your accounts' : p.free >= 0 ? `${aside.join(', ')}, ${money(p.free)} to keep` : `${aside.join(', ')}: ${money(-p.free)} more than this`;
  return `<div class="card" id="plan-card"><h2>Your plan for ${monthName(p.ym)}</h2>
      <div class="small muted">${short ? 'You would be short by' : 'You could set aside'}</div><div class="big-figure ${short ? 'bad' : ''}">${money(Math.abs(p.left))}</div>
      <div class="small muted">of your ${usual} income of ${money(p.income)}</div>
      <div class="split" aria-hidden="true"><div class="plan-bills" style="flex:${p.bills}"></div><div class="plan-day" style="flex:${p.everyday}"></div>${short ? '' : `<div class="plan-aside" style="flex:${p.left}"></div>`}</div>
      <ul class="list" style="margin-top:6px">
        ${row('plan-bills', 'Bills', p.bills, p.bills ? 'Your recurring entries' : 'No recurring bills set up yet')}
        ${row('plan-day', 'Everyday spending', p.everyday, p.three ? 'What you usually spend' : `What you spent in ${monthName(p.from)}`)}
        ${short ? '' : row('plan-aside', 'Set aside', p.left, rest)}
      </ul>
      ${short ? '<p class="small muted" style="margin-bottom:0">Spending has to come down for this month to work. Limits for your largest areas are a good start.</p>' : ''}
      ${planInUse(p) ? '<p class="small good plan-used">These are your budgets now.</p>' : `<button class="btn" data-useplan style="margin-top:10px">Use this plan as my budgets</button>`}</div>`;
}

/** Shows the budgets now next to the plan's, and replaces them only when confirmed. */
function planSheet(scroll = 0) {
  const p = monthPlan(adviceFigures()); if (!p) return;
  const now = new Map(liveLimits().map(l => [l.categoryId, l.amount])), planned = new Map(p.areas.map(a => [a.cat.id, a.limit]));
  const amount = n => (n ? money(n) : 'None');
  const row = (name, a, b) => `<tr><th scope="row">${name}</th><td>${amount(a)}</td><td>${amount(b)}</td></tr>`;
  const cats = db.categories.filter(c => now.has(c.id) || planned.has(c.id)).sort((a, b) => (planned.get(b.id) || 0) - (planned.get(a.id) || 0));
  openSheet(`${sheetHead('Use the plan as budgets')}
    <p class="hint" style="margin-top:0">Rounded to easy amounts. They repeat every month until you change them.</p>
    <table class="compare-table plan-table"><thead><tr><th scope="col"></th><th scope="col">Now</th><th scope="col">Plan</th></tr></thead><tbody>
      ${row('Save each month', db.budgets.target, p.target)}${cats.map(c => row(`${esc(c.emoji)} ${esc(c.name)}`, now.get(c.id), planned.get(c.id))).join('')}</tbody></table>
    <div class="sheet-foot"><button class="btn" data-confirm>${hasBudgets() ? 'Replace my budgets' : 'Set these budgets'}</button></div>`, s => {
    s.scrollTop = scroll;
    openedDetail = () => planSheet(s.scrollTop);
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if ('close' in b.dataset) closeSheet();
      else if ('confirm' in b.dataset) {
        const before = db.budgets, gone = before.limits.filter(l => !db.categories.some(c => c.id === l.categoryId)); // limits of deleted categories stay saved
        db.budgets = { target: p.target, limits: [...p.areas.map(a => ({ categoryId: a.cat.id, amount: a.limit })), ...gone] };
        persist(); closeSheet(); render();
        toast('Budgets set', () => { db.budgets = before; persist(); return 'Your old budgets are back'; });
      }
    };
  });
}
