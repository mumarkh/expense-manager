'use strict';

/* ============================================================
   Recurring entries: bills, salary, committee installments and
   investments that are set up once and confirmed when due.

   Nothing is recorded until the person confirms. Each item keeps the
   date of its next occurrence in `next`; confirming or skipping moves
   it one week, month or year on. The recorded entry carries
   `recurringId` and `recurringDue`, so deleting it makes the item due again.

   Loaded before app.js (Home needs it on the first draw), so nothing
   here may use app.js while loading, only inside functions.

   db.recurring: { id, name, action (see ACTIONS), amount, varies, accountId,
     categoryId | committeeId | investmentId, every: week | month | year,
     day (weekday 0-6 or day of month 1-31), month (1-12, yearly only),
     remind (days before), next, snooze (not shown before this date), createdAt }
   ============================================================ */

const RECUR_KINDS = [
  { id: 'expense', name: 'Expense', emoji: '💸', actions: ['sendpay', 'online', 'pos', 'spend'] },
  { id: 'income', name: 'Income', emoji: '💰', actions: ['salary', 'otherin', 'found'] },
  { id: 'committee', name: 'Committee', emoji: '🗓️', actions: ['cpay'] },
  { id: 'investment', name: 'Investment', emoji: '📈', actions: ['invest'] },
];
/** Other things with a due date, shown under "Due now" and in the phone reminders. Each function returns
    [{ name, emoji, date, from: first day to show it, amount: text, attr: what its button does, word: on the button }]. */
const OTHER_DUES = [];
const otherDues = () => OTHER_DUES.flatMap(f => f()).sort((a, b) => a.date.localeCompare(b.date));

/** Other phone notifications. Each function returns [{ day, title, body }]. */
const OTHER_NOTICES = [];

const RECUR_REMIND = [[0, 'On the day'], [1, '1 day before'], [3, '3 days before']];
const REMIND_HOUR = 9;
const recurKind = r => RECUR_KINDS.find(k => k.actions.includes(r.action));

/* ---------------- Dates ---------------- */

/** Day `day` of a month, or its last day when the month is shorter. `m` counts from 0 and may run over. */
const dayInMonth = (y, m, day) => isoDate(new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate())));

/** When `r` falls in the week (Mon-Sun), month or year that contains `date`. */
function occurrenceIn(r, date) {
  const d = parseDate(date);
  if (r.every === 'week') return isoDate(addDays(periodRange('week', d).start, (r.day + 6) % 7));
  return dayInMonth(d.getFullYear(), r.every === 'year' ? r.month - 1 : d.getMonth(), r.day);
}
/** The occurrence after the one on `date`. */
function nextAfter(r, date) {
  const d = parseDate(date);
  if (r.every === 'week') return isoDate(addDays(d, 7));
  if (r.every === 'year') return dayInMonth(d.getFullYear() + 1, r.month - 1, r.day);
  return dayInMonth(d.getFullYear(), d.getMonth() + 1, r.day);
}
function firstDue(r, from) {
  const d = occurrenceIn(r, from);
  return d >= from ? d : nextAfter(r, d);
}
const dayBefore = (date, n) => isoDate(addDays(parseDate(date), -n));
const daysUntil = date => Math.round((parseDate(date) - parseDate(today())) / 86400000);

/* ---------------- Reading ---------------- */

/** Checks saved or imported items, like the rest of sanitize() in app.js. */
function cleanRecurring(items) {
  return list(items).slice(0, 500).map(x => {
    const every = ['week', 'month', 'year'].includes(x.every) ? x.every : 'month';
    const r = { id: idOf(x.id), name: txt(x.name, 60).trim() || 'Recurring entry', action: txt(x.action, 32),
      amount: round2(numIn(x.amount, 0, MAX_AMOUNT, 0)), varies: x.varies === true, accountId: txt(x.accountId, 64), every,
      day: every === 'week' ? intIn(x.day, 0, 6, 1) : intIn(x.day, 1, 31, 1),
      remind: RECUR_REMIND.some(([n]) => n === x.remind) ? x.remind : 0, createdAt: stamp(x.createdAt) };
    if (every === 'year') r.month = intIn(x.month, 1, 12, 1);
    for (const k of ['categoryId', 'committeeId', 'investmentId']) if (x[k] != null) r[k] = txt(x[k], 64);
    r.next = isValidDate(x.next) ? x.next : firstDue(r, today());
    if (isValidDate(x.snooze)) r.snooze = x.snooze;
    return r;
  }).filter(r => recurKind(r) && r.amount > 0);
}

/** Installments left for a committee item; anything else goes on until it is deleted. */
function timesLeft(r) {
  if (r.action !== 'cpay') return Infinity;
  const c = db.committees.find(x => x.id === r.committeeId);
  return c ? committeeSummary(c).left : 0;
}
const recurOut = r => DEBIT_TYPES.includes(actionById(r.action).type);
const recurEmoji = r => entryTitle({ ...actionById(r.action), ...r, type: actionById(r.action).type }).emoji;
const doneWord = r => ({ income: 'Received', investment: 'Done' }[recurKind(r).id] || 'Paid');
function lastConfirmed(r) {
  return sortNewest(db.entries.filter(e => e.recurringId === r.id))[0];
}
/** The set amount, or for one that changes, what it was last time. */
const expectedAmount = r => (r.varies && lastConfirmed(r)?.amount) || r.amount;
/** First day the item shows under "Due now". */
const showsFrom = r => { const d = dayBefore(r.next, r.remind); return r.snooze && r.snooze > d ? r.snooze : d; };
const byNext = (a, b) => a.next.localeCompare(b.next) || a.name.localeCompare(b.name);
const activeRecurring = () => db.recurring.filter(r => timesLeft(r) > 0).sort(byNext);
const isDue = r => showsFrom(r) <= today();

function dueText(date) {
  const n = daysUntil(date);
  if (n === 0) return 'Due today';
  if (n === 1) return 'Due tomorrow';
  if (n > 1) return `Due in ${n} days`;
  return `<span class="bad">${n === -1 ? 'Due yesterday' : 'Was due ' + esc(shortDate(date))}</span>`;
}
function scheduleText(r) {
  const n = r.day, th = n + (n % 100 > 10 && n % 100 < 14 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  if (r.every === 'week') return 'Every ' + DAYS[r.day];
  return r.every === 'year' ? `Yearly on ${r.day} ${MONTHS[r.month - 1]}` : `Monthly on the ${th}`;
}

/** What is still to pay, and how many items are confirmed, in the current month. Overdue ones count too. */
function recurringMonth() {
  const r = periodRange('month', new Date()), from = isoDate(r.start), to = isoDate(r.end);
  let toPay = 0, waiting = 0;
  for (const x of activeRecurring()) {
    const left = timesLeft(x), amount = expectedAmount(x);
    for (let d = x.next, i = 0; d < to && i < left; d = nextAfter(x, d), i++) { waiting++; if (recurOut(x)) toPay += amount; }
  }
  const ids = new Set(db.recurring.map(x => x.id));
  const done = db.entries.filter(e => ids.has(e.recurringId) && e.recurringDue >= from && e.recurringDue < to).length;
  return { toPay, done, total: done + waiting, label: MONTHS_FULL[r.start.getMonth()] };
}

/* ---------------- Confirming ---------------- */

/** The matching action for an account: a bill paid from cash is a cash expense, and so on. */
function actionFor(action, acc) {
  const kind = recurKind({ action }).id, cash = acc.kind === 'cash';
  if (kind === 'expense') return cash ? 'spend' : action === 'spend' ? 'sendpay' : action;
  if (kind === 'income' && action !== 'salary') return cash ? 'found' : 'otherin';
  return action;
}
/** Whether what the item points at (category, committee, investment) still exists. */
function targetExists(r) {
  const need = actionById(r.action).needs;
  if (need === 'category') return db.categories.some(c => c.id === r.categoryId);
  if (need === 'committee') return db.committees.some(c => c.id === r.committeeId);
  if (need === 'investment') return db.investments.some(i => i.id === r.investmentId);
  return true;
}
const canPayAtOnce = r => !r.varies && targetExists(r) && openAccounts().some(a => a.id === r.accountId);

function settle(r, { amount, accountId, date }) {
  const act = actionById(actionFor(r.action, accById(accountId)));
  const e = { id: uid(), type: act.type, action: act.id, amount, date, note: r.name, accountId,
    createdAt: new Date().toISOString(), origin: 'recurring', recurringId: r.id, recurringDue: r.next };
  if (act.source) e.source = act.source;
  if (act.method) e.method = act.method;
  if (act.needs) { const k = act.needs + 'Id'; e[k] = r[k]; }
  db.entries.push(e);
  moveOn(r);
  return `${r.name}: ${money(amount)} recorded`;
}
function moveOn(r) { r.next = nextAfter(r, r.next); delete r.snooze; }

/** Called when an entry is deleted: if it was the latest confirmation, the item becomes due again. */
function undoSettled(e) {
  const r = everyRecurring().find(x => x.id === e.recurringId);
  if (r && e.recurringDue && nextAfter(r, e.recurringDue) === r.next) r.next = e.recurringDue;
}
/** Called when a deleted entry is restored: what it paid is no longer due. */
function redoSettled(e) {
  const r = everyRecurring().find(x => x.id === e.recurringId);
  if (r && e.recurringDue === r.next) moveOn(r);
}

let lastPaidTap = 0;
/** The "Paid" button on Home. */
function payNow(id) {
  const r = db.recurring.find(x => x.id === id); if (!r) return;
  // The list moves up after a tap, so a double tap would confirm the next item too.
  if (Date.now() - lastPaidTap < 700) return;
  if (!canPayAtOnce(r)) { recurringConfirm(id); return; }
  lastPaidTap = Date.now();
  const msg = settle(r, { amount: r.amount, accountId: r.accountId, date: today() });
  const saved = persist(); render();
  toast(saved ? msg : 'Could not save: phone storage is full');
}

/* ---------------- Screens ---------------- */

const recurRow = (r, sub, right, attrs = '') => `<li ${attrs}><div class="emoji">${esc(recurEmoji(r))}</div>
  <div class="grow"><div class="title entry-name">${esc(r.name)}</div><div class="small muted">${sub}</div></div>${right}</li>`;
const recurAmount = r => (r.varies ? 'About ' : '') + money(expectedAmount(r));

/** Whether something on the due card is due already, not only coming up. */
const anythingDue = () => activeRecurring().some(isDue) || otherDues().some(x => x.from <= today());

/** Home: what to confirm now and what comes next. Empty until something recurring is set up. */
function dueCard() {
  const all = activeRecurring(), others = otherDues(); if (!all.length && !others.length) return '';
  // Tapping a row opens the whole list, or the thing itself; only the button of a recurring entry confirms its payment.
  const otherRow = (x, sub, right) => `<li class="tap" ${x.attr}><div class="emoji">${esc(x.emoji)}</div>
    <div class="grow"><div class="title entry-name">${esc(x.name)}</div><div class="small muted">${sub}${x.amount ? ` · ${x.amount}` : ''}</div></div>${right}</li>`;
  const list = [
    ...all.map(r => ({ date: r.next, due: isDue(r), html: (sub, right) => recurRow(r, `${sub} · ${recurAmount(r)}`, right, 'class="tap" data-page="recurring"'),
      button: `<button class="btn small" data-paid="${esc(r.id)}" aria-label="${esc(doneWord(r) + ': ' + r.name)}">${doneWord(r)}</button>` })),
    ...others.map(x => ({ date: x.date, due: x.from <= today(), html: (sub, right) => otherRow(x, sub, right), button: `<button class="btn small" ${x.attr} aria-label="${esc(x.name)}">${x.word}</button>` })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const due = list.filter(x => x.due), next = list[0];
  if (!due.length) return `<div class="card due-card calm"><ul class="list">${next.html(`Next: ${esc(shortDate(next.date))}`, '<span class="muted">›</span>')}</ul></div>`;
  return `<div class="card due-card"><ul class="list">${due.map(x => x.html(dueText(x.date), x.button)).join('')}</ul></div>`;
}

/** The Recurring entries page of Settings. */
function recurringPage() {
  const active = activeRecurring(), over = db.recurring.filter(r => timesLeft(r) <= 0);
  const m = recurringMonth(), monthEnd = isoDate(periodRange('month', new Date()).end), monthStart = isoDate(periodRange('month', new Date()).start);
  const status = r => {
    const last = lastConfirmed(r), n = daysUntil(r.next);
    if (r.next >= monthEnd && last && last.recurringDue >= monthStart) return doneWord(r).toLowerCase();
    if (n < 0) return '<span class="bad">overdue</span>';
    return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n < 14 ? `in ${n} days` : 'next ' + esc(shortDate(r.next));
  };
  const row = (r, st) => recurRow(r, `${scheduleText(r)} · ${st}`,
    `<span class="amt ${recurOut(r) ? '' : 'good'}">${recurAmount(r)}</span><span class="muted">›</span>`, `class="tap" data-item="${esc(r.id)}"`);
  return `<div class="card">
    ${db.recurring.length ? `<div class="stats">
      ${stat(`Still to pay in ${esc(m.label)}`, money(m.toPay))}${stat('Already confirmed', `${m.done} of ${m.total}`)}
    </div>
    <ul class="list">${active.map(r => row(r, status(r))).join('')}${over.map(r => row(r, 'finished')).join('')}</ul>`
      : '<div class="empty">Nothing here yet.<br>Add rent, bills, school fees, salary or a committee installment.</div>'}
    <button class="btn" data-add style="margin-top:12px">+ Add recurring entry</button>
    ${reminderNote()}
  </div>`;
}
function mountRecurringPage(el) {
  el.onclick = ev => {
    const b = ev.target.closest('button,[data-item]'); if (!b) return;
    if ('notify' in b.dataset) allowReminders().then(ok => { render(); toast(ok ? 'Phone notifications are on' : 'Allow notifications for Expense Manager in Android settings'); });
    else if ('add' in b.dataset) recurringForm();
    else recurringConfirm(b.dataset.item);
  };
}

function recurringConfirm(id) {
  const r = db.recurring.find(x => x.id === id); if (!r) return;
  const kind = recurKind(r).id, accs = openAccounts().filter(a => kind === 'expense' || !isCard(a)), last = lastConfirmed(r), out = recurOut(r);
  const over = timesLeft(r) <= 0, ok = targetExists(r) && !over && accs.length;
  let accountId = accs.some(a => a.id === r.accountId) ? r.accountId : accs.find(a => a.id === defaultAccountId())?.id || accs[0]?.id;
  const word = doneWord(r);
  let choosing = false; // whether the accounts are showing
  const accRow = () => { const a = accById(accountId); return formRow(choosing ? 'account' : null, 'account', out ? 'From' : 'Into', `${esc(a.emoji || '')} ${esc(a.name)}`, chipRow('accountId', accs, accountId)); };
  openSheet(`
    ${sheetHead(`${esc(recurEmoji(r))} ${esc(r.name)}`, '<button type="button" class="link-btn" data-edititem>Edit</button>')}
    <p class="small muted" style="margin:0 0 12px">${over ? 'All installments are paid.' : `${dueText(r.next)} · ${esc(prettyDate(r.next))}`}</p>
    ${ok ? `<form id="r-form" autocomplete="off">
      <label class="big-amount"><span>Rs</span><input id="r-amount" data-money inputmode="decimal" placeholder="0" value="${esc(withCommas(String(expectedAmount(r))))}" aria-label="Amount in PKR"></label>
      ${last ? `<p class="hint" style="text-align:center">Last time: ${money(last.amount)} on ${esc(shortDate(last.date))}</p>` : ''}
      <div class="form-rows"><div id="r-acc">${accRow()}</div>${dateRow('r-date', today())}</div>
    </form>` : over ? '' : `<p class="hint bad">${accs.length ? 'What this was for has been deleted. Edit it to choose again.' : 'Add an account in Settings first.'}</p>`}
    ${over ? '' : `<div class="btn-row">
      ${isDue(r) ? '<button type="button" class="btn secondary" data-later>Remind tomorrow</button>' : ''}
      <button type="button" class="btn secondary" data-skip>Skip this ${r.every}</button>
    </div>`}
    ${ok ? `<div class="sheet-foot"><button class="btn" type="submit" form="r-form">Confirm ${word === 'Done' ? 'done' : word.toLowerCase()}</button></div>` : ''}`, s => {
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if (b.dataset.set || b.dataset.open) {
        if (b.dataset.set) accountId = b.dataset.v;
        choosing = !b.dataset.set && !choosing;
        s.querySelector('#r-acc').innerHTML = accRow();
        s.querySelector('#r-acc [data-open]').focus({ preventScroll: true });
      }
      else if ('close' in b.dataset) closeSheet();
      else if ('edititem' in b.dataset) recurringForm(r);
      else if ('later' in b.dataset) {
        r.snooze = isoDate(addDays(new Date(), 1));
        persist(); closeSheet(); render(); toast('I will remind you tomorrow');
      } else if ('skip' in b.dataset) {
        if (!confirm(`Skip "${r.name}" due ${shortDate(r.next)}? Nothing will be recorded.`)) return;
        moveOn(r);
        persist(); closeSheet(); render(); toast(`Skipped. Next: ${shortDate(r.next)}`);
      }
    };
    s.onsubmit = ev => {
      ev.preventDefault();
      const amount = parseAmount(s.querySelector('#r-amount').value), date = s.querySelector('#r-date').value;
      if (!amount) { toast('Enter a valid amount'); s.querySelector('#r-amount').focus(); return; }
      if (!isValidDate(date)) { toast('Check the date'); return; }
      const msg = settle(r, { amount, accountId, date });
      const saved = persist(); closeSheet(); render();
      toast(saved ? msg : 'Could not save: phone storage is full');
    };
  });
}

function recurringForm(existing) {
  const now = new Date();
  const st = existing ? { ...existing, amount: String(existing.amount) }
    : { name: '', action: 'sendpay', amount: '', varies: false, accountId: defaultAccountId(), categoryId: null,
      every: 'month', day: now.getDate(), remind: 1 };
  st.kind = recurKind(st).id;
  st.weekday = st.every === 'week' ? st.day : now.getDay();
  st.monthDay = String(st.every === 'week' ? now.getDate() : st.day);
  st.month = st.month || now.getMonth() + 1;

  /** The schedule as typed, or null when the day is not a real one. */
  const schedule = () => {
    if (st.every === 'week') return { every: 'week', day: Number(st.weekday) };
    const day = /^\s*\d{1,2}\s*$/.test(st.monthDay) ? Number(st.monthDay) : 0;
    const max = st.every === 'year' ? new Date(2024, st.month, 0).getDate() : 31; // 2024: allows 29 Feb
    if (day < 1 || day > max) return null;
    return st.every === 'year' ? { every: 'year', day, month: Number(st.month) } : { every: 'month', day };
  };
  // Editing keeps the current period, so an unpaid bill stays due and a paid one is not asked for twice.
  const dueWith = sch => (existing && existing.every === sch.every ? occurrenceIn(sch, existing.next) : firstDue(sch, today()));
  const hint = () => {
    const sch = schedule();
    if (!sch) return 'Enter a day that exists in this month.';
    return `${existing ? 'Next' : 'First'} due ${prettyDate(dueWith(sch))}.${sch.every === 'month' && sch.day > 28 ? ' In shorter months, the last day.' : ''}`;
  };

  const draw = s => {
    const accs = db.accounts.filter(a => (!a.closed || a.id === st.accountId) && (st.kind === 'expense' || !isCard(a)));
    if (!accs.some(a => a.id === st.accountId)) st.accountId = accs[0]?.id;
    const acc = accById(st.accountId);
    st.action = actionFor(st.action, acc);
    if (!db.committees.some(c => c.id === st.committeeId)) st.committeeId = db.committees[0]?.id;
    if (!db.investments.some(i => i.id === st.investmentId)) st.investmentId = db.investments[0]?.id;
    let extra = '';
    const cat = db.categories.find(c => c.id === st.categoryId), row = (...x) => formRow(st.open, ...x);
    if (st.kind === 'expense') extra = row('category', 'Category', cat ? `${esc(cat.emoji)} ${esc(cat.name)}` : '<span class="muted">Choose one</span>', chipRow('categoryId', db.categories, st.categoryId));
    else if (st.kind === 'income') extra = row('income', 'Income', st.action === 'salary' ? 'Salary' : 'Other income', chipRow('action', [{ id: 'salary', name: 'Salary' }, { id: acc.kind === 'cash' ? 'found' : 'otherin', name: 'Other income' }], st.action));
    else if (st.kind === 'committee') extra = db.committees.length
      ? `<div class="field"><label>Committee</label>${chipRow('committeeId', db.committees, st.committeeId)}</div><p class="hint">Reminders stop after the last installment.</p>`
      : '<p class="hint bad">Create the committee first on the Savings tab.</p>';
    else extra = db.investments.length
      ? `<div class="field"><label>Investment</label>${chipRow('investmentId', db.investments, st.investmentId)}</div>`
      : '<p class="hint bad">Create the investment first on the Savings tab.</p>';
    const seg = (field, items, cur) => `<div class="seg">${items.map(([v, label]) => `<button type="button" data-set="${field}" data-v="${v}" class="${String(cur) === String(v) ? 'active' : ''}">${label}</button>`).join('')}</div>`;
    const dayInput = label => `<div class="field grow"><label for="r-day">${label}</label><input id="r-day" inputmode="numeric" maxlength="2" value="${esc(st.monthDay)}"></div>`;

    const methods = [{ id: 'sendpay', name: 'Bank transfer' }, { id: 'online', name: 'Online' }, { id: 'pos', name: 'Card' }];
    const remind = RECUR_REMIND.map(([n, name]) => ({ id: String(n), name }));
    s.innerHTML = `
      <form autocomplete="off">
      ${sheetHead(existing ? 'Edit recurring entry' : 'New recurring entry')}
      ${chipRow('kind', RECUR_KINDS, st.kind)}
      <label class="big-amount"><span>${st.varies ? 'About Rs' : 'Rs'}</span><input id="r-amount" data-money inputmode="decimal" placeholder="0" value="${esc(withCommas(String(st.amount)))}" aria-label="${st.varies ? 'Usual amount' : 'Amount'} in PKR"></label>
      ${seg('varies', [['', 'Same every time'], ['1', 'Changes each time']], st.varies ? '1' : '')}
      <div class="form-rows wide">
        <label class="form-row"><span class="l">Name</span><input id="r-name" class="grow" maxlength="60" value="${esc(st.name)}" placeholder="${{ expense: 'e.g. House rent', income: 'e.g. Salary', committee: 'e.g. Office committee', investment: 'e.g. Monthly mutual fund' }[st.kind]}"></label>
        ${extra}
        ${row('account', st.kind === 'income' ? 'Received in' : 'Paid from', `${esc(acc.emoji || '')} ${esc(acc.name)}`, chipRow('accountId', accs, st.accountId))}
        ${st.kind === 'expense' && acc.kind !== 'cash' ? row('method', 'Paid by', esc(methods.find(m => m.id === st.action)?.name || ''), chipRow('action', methods, st.action)) : ''}
        ${row('remind', 'Remind me', esc(remind.find(x => x.id === String(st.remind))?.name || ''), chipRow('remind', remind, String(st.remind)))}
      </div>
      <div class="form-label detail-label">Repeats</div>
      ${seg('every', [['week', 'Weekly'], ['month', 'Monthly'], ['year', 'Yearly']], st.every)}
      <div class="repeat-day">${st.every === 'week' ? chipRow('weekday', [1, 2, 3, 4, 5, 6, 0].map(d => ({ id: String(d), name: DAYS[d] })), String(st.weekday))
        : st.every === 'month' ? dayInput('Day of the month')
        : `<div class="row">${dayInput('Day')}<div class="field grow"><label for="r-month">Month</label><select id="r-month">${MONTHS_FULL.map((m, i) => `<option value="${i + 1}" ${i + 1 === Number(st.month) ? 'selected' : ''}>${m}</option>`).join('')}</select></div></div>`}</div>
      <p class="hint" id="r-first">${esc(hint())}</p>
      ${existing ? '<button type="button" class="btn danger" data-del>Delete</button>' : ''}
      <div class="sheet-foot"><button class="btn" type="submit">${existing ? 'Save' : 'Add recurring entry'}</button></div></form>`;
  };
  const capture = s => {
    st.name = s.querySelector('#r-name').value;
    st.amount = s.querySelector('#r-amount').value;
    st.monthDay = s.querySelector('#r-day')?.value ?? st.monthDay;
    st.month = Number(s.querySelector('#r-month')?.value) || st.month;
  };

  openSheet('', s => {
    draw(s);
    s.oninput = () => { capture(s); s.querySelector('#r-first').textContent = hint(); };
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      const { set, v, open } = b.dataset;
      if (open) {
        capture(s);
        st.open = st.open === open ? null : open;
        const top = s.scrollTop;
        draw(s); s.scrollTop = top;
        s.querySelector(`[data-open="${open}"]`).focus({ preventScroll: true });
        s.querySelector('.form-choices')?.scrollIntoView({ block: 'nearest' });
      } else if (set) {
        capture(s);
        st.open = null;
        st[set] = set === 'varies' ? v === '1' : set === 'remind' ? Number(v) : v;
        if (set === 'kind') st.action = RECUR_KINDS.find(k => k.id === v).actions[0];
        // A committee's installment is already known.
        if (st.kind === 'committee' && ['kind', 'committeeId'].includes(set)) {
          const c = db.committees.find(x => x.id === st.committeeId) || db.committees[0];
          if (c && c.installment && (set === 'committeeId' || !String(st.amount).trim())) st.amount = String(c.installment);
        }
        const top = s.scrollTop;
        draw(s); s.scrollTop = top;
      } else if ('del' in b.dataset) {
        if (!confirm(`Stop and delete "${existing.name}"? Entries already recorded stay in your history. ${CAN_RESTORE}`)) return;
        moveToTrash('recurring', existing);
        persist(); closeSheet(); render(); toast('Moved to Recently deleted');
      } else if ('close' in b.dataset) askCloseSheet();
    };
    s.onsubmit = ev => {
      ev.preventDefault();
      capture(s);
      const amount = parseAmount(st.amount), sch = schedule(), need = actionById(st.action).needs;
      const target = need && st[need + 'Id'];
      if (need && !targetExists(st)) { toast(need === 'category' ? 'Choose a category' : `Create the ${need} first on the Savings tab`); return; }
      const name = st.name.trim() || (need === 'committee' ? comById(target).name : need === 'investment' ? invById(target).name : '');
      if (!name) { toast('Give it a name'); s.querySelector('#r-name').focus(); return; }
      if (!amount) { toast('Enter a valid amount'); s.querySelector('#r-amount').focus(); return; }
      if (!sch) { toast('Check the day'); s.querySelector('#r-day').focus(); return; }
      const rec = { id: existing?.id || uid(), name, action: st.action, amount, varies: !!st.varies, accountId: st.accountId, ...sch,
        remind: st.remind, next: dueWith(sch), createdAt: existing?.createdAt || new Date().toISOString() };
      if (need) rec[need + 'Id'] = target;
      if (existing?.snooze && rec.next === existing.next) rec.snooze = existing.snooze;
      db.recurring = existing ? db.recurring.map(x => (x.id === existing.id ? rec : x)) : [...db.recurring, rec];
      const saved = persist(); closeSheet(); render();
      toast(saved ? `Saved. ${existing ? 'Next' : 'First'} due ${shortDate(rec.next)}` : 'Could not save: phone storage is full');
      allowReminders();
    };
  });
}

/* ---------------- Phone notifications (Android app only) ----------------
   Upcoming reminders are handed to Android each time something changes or the app
   opens, so they arrive with the app closed. Amounts are left out because
   notifications can show on a locked screen. */

let remindersOn = null; // null until Android has been asked
let sentPlan = '';      // the plan Android has now, to avoid setting the same one again
let syncing = false, syncAgain = false;

function reminderNote() {
  if (!nativePlugin('LocalNotifications')) return NATIVE ? '' : '<p class="small muted">In the browser, reminders show on Home when you open the app. The Android app can also send phone notifications.</p>';
  if (remindersOn === false) return '<p class="small muted" style="margin-bottom:6px">Phone notifications are off, so reminders only show on Home.</p><button class="btn secondary" data-notify>Turn on notifications</button>';
  return `<p class="small muted">Phone notifications arrive around ${REMIND_HOUR} am.</p>`;
}

/** Reminders to set from `now` on: the next few for each item, soonest first. */
function reminderPlan(now = new Date()) {
  const at = date => { const d = parseDate(date); d.setHours(REMIND_HOUR); return d; };
  const plan = [];
  const whenDue = (due, day) => {
    const left = Math.round((parseDate(due) - parseDate(day)) / 86400000);
    return left < 0 ? `was due ${shortDate(due)}` : left === 0 ? 'is due today' : left === 1 ? 'is due tomorrow' : `is due in ${left} days`;
  };
  for (const r of activeRecurring()) {
    const n = Math.min(r.every === 'week' ? 6 : 3, timesLeft(r));
    for (let due = r.next, i = 0; i < n; due = nextAfter(r, due), i++) {
      let day = i ? dayBefore(due, r.remind) : showsFrom(r);
      if (at(day) <= now && day < due) day = due; // too late for the early reminder: remind on the day itself
      if (at(day) <= now) continue;
      plan.push({ at: at(day), title: `${r.name} ${whenDue(due, day)}`, body: 'Open Expense Manager to confirm it.' });
    }
  }
  for (const x of otherDues()) for (const day of new Set([x.from, x.date]))
    if (at(day) > now) plan.push({ at: at(day), title: `${x.name}: ${whenDue(x.date, day)}`, body: 'Open Expense Manager to see it.' });
  for (const x of OTHER_NOTICES.flatMap(f => f())) if (at(x.day) > now) plan.push({ at: at(x.day), title: x.title, body: x.body });
  return plan.sort((a, b) => a.at - b.at).slice(0, 60);
}

async function syncReminders() {
  const p = nativePlugin('LocalNotifications'); if (!p) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  try {
    remindersOn = (await p.checkPermissions()).display === 'granted';
    const plan = remindersOn ? reminderPlan() : [], key = JSON.stringify(plan);
    if (remindersOn && key !== sentPlan) {
      sentPlan = '';
      await p.cancelAll();
      if (plan.length) {
        await p.createChannel({ id: 'due', name: 'Due reminders', description: 'Bills and other recurring entries', importance: 4 });
        // Not exact to the minute, which would need a special Android permission.
        await p.schedule({ notifications: plan.map((x, i) => ({ id: i + 1, title: x.title, body: x.body, channelId: 'due', isExactNotification: false, schedule: { at: x.at, allowWhileIdle: true } })) });
      }
      sentPlan = key;
    }
  } catch (e) { console.warn('Could not set reminders', e); }
  syncing = false;
  if (syncAgain) { syncAgain = false; await syncReminders(); }
}

/** Asks Android for permission to notify, if needed. Resolves to whether it is given. */
async function allowReminders() {
  const p = nativePlugin('LocalNotifications'); if (!p) return false;
  try {
    if ((await p.checkPermissions()).display !== 'granted') await p.requestPermissions();
  } catch (e) { console.warn('Could not ask for notifications', e); }
  await syncReminders();
  return remindersOn === true;
}

document.addEventListener('datasaved', syncReminders);
