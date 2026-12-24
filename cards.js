'use strict';
/* ---------------- Credit cards ----------------
   A card is an account with `card: { limit, billDay, payDay, remind, fixed }`. Its balance is minus what is owed.
   A purchase counts as spending on the day it is made, so paying the bill is only a transfer to the card.
   What is owed is taken off the net worth, and the unused limit is never counted as money.
   `fixed` ({ date, amount }) is a bill amount the person corrected.
   Loaded before app.js, so nothing here may use app.js until something is called. */

const CARD_REMIND = [[1, '1 day before'], [3, '3 days before'], [7, '7 days before']];
const CARD_ACTIONS = ['pos', 'online', 'atm']; // what can be paid with a card
const isCard = a => !!(a && a.card);
const cards = () => db.accounts.filter(isCard);
const moneyAccounts = () => db.accounts.filter(a => !isCard(a));
const cardOwed = a => -accountBalance(a.id);
const cardsOwed = () => sum(cards(), cardOwed);

/** Checks the card part of a saved or imported account, like the rest of sanitize() in app.js. */
function cleanCard(c) {
  if (!isObj(c)) return null;
  const r = { limit: round2(numIn(c.limit, 0, MAX_AMOUNT, 0)), billDay: intIn(c.billDay, 1, 31, 1), payDay: intIn(c.payDay, 1, 31, 15),
    remind: CARD_REMIND.some(([n]) => n === c.remind) ? c.remind : 3 };
  if (isObj(c.fixed) && isValidDate(c.fixed.date) && numIn(c.fixed.amount, 0, MAX_AMOUNT, null) !== null) r.fixed = { date: c.fixed.date, amount: round2(Number(c.fixed.amount)) };
  return r;
}

const dayOfMonth = (ym, n) => { const d = parseDate(ym + '-01'); return dayInMonth(d.getFullYear(), d.getMonth(), n); }; // its last day when the month is shorter

/** The last bill: its date, amount, what is left of it, and the day to pay by. */
function cardBill(a) {
  const { billDay, payDay, fixed } = a.card, month = today().slice(0, 7);
  const thisMonth = dayOfMonth(month, billDay), date = thisMonth <= today() ? thisMonth : dayOfMonth(addMonths(month, -1), billDay);
  const mine = db.entries.filter(e => e.accountId === a.id || e.toAccountId === a.id);
  const counted = -((Number(a.opening) || 0) + sum(mine.filter(e => e.date <= date), e => delta(e, a.id)));
  const amount = Math.max(0, fixed && fixed.date === date ? fixed.amount : counted);
  const since = sortNewest(mine.filter(e => e.date > date));
  const left = Math.max(0, Math.min(amount - sum(since, e => Math.max(0, delta(e, a.id))), cardOwed(a)));
  const ym = date.slice(0, 7), sameMonth = dayOfMonth(ym, payDay);
  return { date, amount, left, since, payBy: sameMonth > date ? sameMonth : dayOfMonth(addMonths(ym, 1), payDay) };
}

/** In "Due now" and the phone reminders, see OTHER_DUES in recurring.js. */
OTHER_DUES.push(() => cards().map(a => ({ a, b: cardBill(a) })).filter(x => x.b.left > 0.5).map(({ a, b }) => ({
  name: `${a.name} bill`, emoji: a.emoji, date: b.payBy, from: dayBefore(b.payBy, a.card.remind), amount: money(b.left), attr: `data-paycard="${esc(a.id)}"`, word: 'Pay' })));

/** Rows under "Your money" on Home: owed, so apart from the total. */
const cardRows = list => list.map(a => `
    <li class="tap" data-card="${esc(a.id)}"><div class="emoji">${esc(a.emoji)}</div><div class="grow"><div class="title">${esc(a.name)}</div><div class="small muted">you owe</div></div>
      ${secret(cardOwed(a), { neg: false })}<span class="muted">›</span></li>`).join('');
function cardDetail(id, scroll = 0) {
  const a = db.accounts.find(x => x.id === id); if (!isCard(a)) return;
  const b = cardBill(a), owed = cardOwed(a), { limit } = a.card, free = limit - owed, n = daysUntil(b.payBy);
  const used = limit ? Math.max(0, Math.min(1, owed / limit)) : 0;
  const when = n < 0 ? 'late' : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`;
  openSheet(`${sheetHead(`${esc(a.emoji)} ${esc(a.name)}`, sheetEye() + '<button type="button" class="link-btn" data-editcard>Edit</button>')}
    ${leadFigure(owed < -0.5 ? 'Paid more than you owe' : 'You owe', veil(Math.abs(owed)), limit ? used : null,
    !limit ? '' : free < 0 ? `<span class="bad">${veil(-free)} over your ${veil(limit)} limit</span>` : `${veil(free)} of your ${veil(limit)} limit is free`)}
    ${factRow(`Last bill, ${esc(shortDate(b.date))}`, veil(b.amount), b.left > 0.5 && b.left < b.amount - 0.5 ? `${veil(b.left)} left` : '')}
    ${factRow('Pay by', b.left > 0.5 ? esc(shortDate(b.payBy)) : 'Nothing to pay', b.left > 0.5 ? `<span class="${n < 0 ? 'bad' : n <= 7 ? 'warn' : ''}">${when}</span>` : '')}
    <div class="form-label detail-label">Since the last bill</div>
    ${b.since.length ? `<ul class="list">${b.since.map(e => entryRow(e, id, true, '', veil)).join('')}</ul>` : '<div class="empty">Nothing yet.</div>'}
    <div class="btn-row"><button class="btn secondary" data-all>All entries</button><button class="btn secondary" data-fix>Correct the bill</button></div>
    <div class="sheet-foot two">${owed > 0.5 ? '<button class="btn" data-pay>Pay the bill</button>' : ''}<button class="btn ${owed > 0.5 ? 'secondary' : ''}" data-buy>Add a purchase</button></div>`, s => {
    s.scrollTop = scroll;
    openedDetail = () => cardDetail(id, s.scrollTop);
    s.onclick = ev => {
      const t = ev.target.closest('button,[data-edit]'); if (!t) return;
      if ('close' in t.dataset) { closeSheet(); return; }
      if ('eye' in t.dataset) return; // see toggleAmounts
      if ('all' in t.dataset) { closeSheet(); VIEW_ACTIONS.accview(id); return; }
      if ('fix' in t.dataset) {
        const v = prompt(`Amount on the bill of ${shortDate(b.date)}`, String(b.amount)); if (v === null) return;
        const amount = /^[\s0.,]+$/.test(v) ? 0 : parseAmount(v);
        if (amount === null) { toast('Enter a valid amount: digits only'); return; }
        a.card.fixed = { date: b.date, amount };
        persist(); render(); cardDetail(id); toast('Bill corrected');
        return;
      }
      sheetParent = () => cardDetail(id);
      if (t.dataset.edit) entryForm(db.entries.find(e => e.id === t.dataset.edit));
      else if ('editcard' in t.dataset) cardForm(a);
      else if ('pay' in t.dataset) payCardForm(id);
      else entryForm(null, { action: 'pos', accountId: id });
    };
  });
}

function payCardForm(id) {
  const a = db.accounts.find(x => x.id === id); if (!isCard(a)) return;
  const b = cardBill(a), owed = cardOwed(a), from = moneyAccounts().filter(x => !x.closed);
  const last = from.find(x => x.id === db.settings.lastAccount) || from.find(x => x.kind === 'bank') || from[0];
  if (!last) { toast('Add a bank or cash account first'); return; }
  const st = { how: b.left > 0.5 ? 'bill' : 'all', from: last.id, amount: '', date: today(), open: null };
  const amounts = { bill: b.left, all: owed };
  const plain = n => withCommas(String(round2(Math.max(0, n))));
  st.amount = plain(amounts[st.how]);
  const draw = s => {
    const payer = accById(st.from);
    const hows = [...(b.left > 0.5 ? [['bill', `${b.left < b.amount - 0.5 ? 'Rest of the bill' : 'Last bill'}: ${money(b.left)}`]] : []), ['all', `All I owe: ${money(owed)}`], ['other', 'Other']];
    s.innerHTML = `<form autocomplete="off" novalidate>${sheetHead(`Pay ${esc(a.name)}`)}
      <div class="field"><label>How much</label><div class="chips">${hows.map(([k, name]) => `<button type="button" class="chip ${st.how === k ? 'active' : ''}" data-how="${k}" aria-pressed="${st.how === k}">${name}</button>`).join('')}</div></div>
      <label class="big-amount"><span>Rs</span><input id="k-amount" data-money inputmode="decimal" placeholder="0" value="${esc(st.amount)}" aria-label="Amount in PKR"></label>
      <div class="form-rows">${formRow(st.open, 'from', 'From', `${esc(payer.emoji || '')} ${esc(payer.name)}`, chipRow('from', from, st.from))}${dateRow('k-date', st.date)}</div>
      <p class="hint" style="margin-top:12px">Not counted as spending again: each purchase was counted on the day you made it.</p>
      <div class="sheet-foot"><button class="btn" type="submit">Confirm paid</button></div></form>`;
  };
  openSheet('', s => {
    draw(s);
    const read = () => { st.amount = s.querySelector('#k-amount').value; st.date = s.querySelector('#k-date').value; };
    s.onclick = ev => {
      const t = ev.target.closest('button'); if (!t) return;
      if ('close' in t.dataset) { askCloseSheet(); return; }
      if (t.dataset.how) { read(); st.how = t.dataset.how; if (st.how !== 'other') st.amount = plain(amounts[st.how]); else st.amount = ''; draw(s); if (st.how === 'other') s.querySelector('#k-amount').focus(); }
      else if (t.dataset.set || t.dataset.open) {
        read(); if (t.dataset.set) st.from = t.dataset.v;
        st.open = t.dataset.open && !st.open ? 'from' : null;
        draw(s); s.querySelector('[data-open]').focus({ preventScroll: true });
      }
    };
    s.onsubmit = ev => {
      ev.preventDefault(); read();
      const amount = parseAmount(st.amount);
      if (!amount) { toast('Enter an amount'); return; }
      if (!isValidDate(st.date)) { toast('Check the date'); return; }
      const e = { id: uid(), type: 'transfer', action: 'move', method: 'own', amount, date: st.date, note: '', accountId: st.from, toAccountId: id, createdAt: new Date().toISOString(), origin: 'manual' };
      db.entries.push(e);
      persist(); closeSheet(); render();
      toast(`${a.name}: ${money(amount)} paid`, () => { db.entries = db.entries.filter(x => x.id !== e.id); persist(); return 'Payment removed'; });
    };
  });
}

function cardForm(existing) {
  const c = existing ? existing.card : { limit: '', billDay: '', payDay: '', remind: 3 };
  const used = existing && db.entries.some(e => e.accountId === existing.id || e.toAccountId === existing.id);
  const shown = v => (v ? withCommas(String(v)) : '');
  let remind = c.remind;
  openSheet(`<form autocomplete="off" novalidate>${sheetHead(existing ? 'Edit credit card' : 'New credit card')}
      <div class="field"><label for="k-name">Name</label><input id="k-name" maxlength="30" value="${esc(existing?.name)}" placeholder="e.g. HBL credit card"></div>
      <div class="row"><div class="field grow"><label for="k-limit">Limit</label><input id="k-limit" data-money inputmode="decimal" placeholder="Rs 0" value="${esc(shown(c.limit))}"></div>
        <div class="field grow"><label for="k-owe">${existing ? 'Owed when added' : 'You owe now'}</label><input id="k-owe" data-money inputmode="decimal" placeholder="Rs 0" value="${esc(shown(existing ? -existing.opening : ''))}"></div></div>
      <div class="row"><div class="field grow"><label for="k-bill">Bill is made on day</label><input id="k-bill" inputmode="numeric" maxlength="2" placeholder="1 to 31" value="${esc(c.billDay)}"></div>
        <div class="field grow"><label for="k-pay">Pay by day</label><input id="k-pay" inputmode="numeric" maxlength="2" placeholder="1 to 31" value="${esc(c.payDay)}"></div></div>
      <div class="field"><label>Remind me to pay</label><div class="chips" id="k-remind">${CARD_REMIND.map(([n, name]) => `<button type="button" class="chip ${n === remind ? 'active' : ''}" data-remind="${n}">${name}</button>`).join('')}</div></div>
      <div class="field"><label for="k-num">Last 4 digits (optional)</label><input id="k-num" inputmode="numeric" maxlength="4" value="${esc(existing?.number || '')}"></div>
      ${existing ? `<label class="row small" style="margin-bottom:12px"><input type="checkbox" id="k-closed" ${existing.closed ? 'checked' : ''}> Card is closed (hide it when adding entries)</label>` : ''}
      ${existing && !used ? '<button type="button" class="btn danger" data-delcard>Delete</button>' : ''}
      <div class="sheet-foot"><button class="btn" type="submit">Save</button></div></form>`, s => {
    s.onclick = ev => {
      const t = ev.target.closest('button'); if (!t) return;
      if ('close' in t.dataset) askCloseSheet();
      else if (t.dataset.remind) { remind = Number(t.dataset.remind); s.querySelectorAll('[data-remind]').forEach(x => x.classList.toggle('active', x === t)); }
      else if ('delcard' in t.dataset && confirm(`Delete "${existing.name}"? ${CAN_RESTORE}`)) { sheetParent = null; moveToTrash('account', existing); persist(); closeSheet(); render(); toast('Moved to Recently deleted'); }
    };
    s.onsubmit = ev => {
      ev.preventDefault();
      const val = k => s.querySelector('#k-' + k).value.trim(), name = val('name');
      const day = v => (/^\d{1,2}$/.test(v) && Number(v) >= 1 && Number(v) <= 31 ? Number(v) : null);
      const limit = parseSigned(val('limit')), owe = parseSigned(val('owe')), billDay = day(val('bill')), payDay = day(val('pay'));
      if (!name) { toast('Enter a name'); return; }
      if (limit === null || limit < 0 || owe === null) { toast('Check the amounts'); return; }
      if (!billDay || !payDay) { toast('Enter both days, from 1 to 31'); return; }
      const card = { limit, billDay, payDay, remind };
      if (c.fixed && c.billDay === billDay) card.fixed = c.fixed;
      const rec = { name, kind: 'bank', emoji: '💳', opening: owe ? -owe : 0, number: val('num').replace(/\D/g, ''), card };
      if (existing) Object.assign(existing, rec, { closed: s.querySelector('#k-closed').checked });
      else { db.accounts.push({ id: uid(), ...rec }); sortAccounts(); }
      persist(); closeSheet(); render(); toast('Saved');
      allowReminders();
    };
  });
}

/** Cards in the monthly statement, apart from the accounts that hold money. */
function cardSection(r, amt) {
  const rows = cards().map(a => ({ a, s: statement(r, a.id) })).filter(x => x.s.items.length || Math.round(x.s.opening));
  const owed = n => (Math.round(n) > 0 ? '-' : '') + amt(n); // a balance above zero means paid too much
  return rows.length ? [{ title: 'Credit cards', note: 'What you owe', cols: [{ label: 'Card', w: .36 }, ...['At start', 'Bought', 'Paid', 'At end'].map(label => ({ label, w: .16, right: true }))],
    rows: rows.map(({ a, s }) => ({ cells: [a.name + (a.number ? ` **${a.number}` : ''), owed(s.opening), amt(s.moneyOut), amt(s.moneyIn), { text: owed(s.closing), bold: true }] })) }] : [];
}
