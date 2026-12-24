'use strict';
/* ---------------- Borrowing ----------------
   Money borrowed from a person and paid back. It is not income and paying it back is not spending.
   Entry types: borrow (money in, may have a pay-back date `payBy`), payback (money out), and forgiven
   (the lender lets go of it: no money moves, and it counts as other income).
   Loaded before app.js, so nothing here may use app.js until something is called. */

const BORROW_TYPES = ['borrow', 'payback', 'forgiven'];
const BORROW_REMIND_DAYS = 3;

/** What is owed to a person. `payBy` is the earliest pay-back date of a loan that is not covered yet. */
function borrowSummary(p) {
  const mine = db.entries.filter(e => e.personId === p.id && BORROW_TYPES.includes(e.type));
  const borrowed = byType(mine, 'borrow'), paid = byType(mine, 'payback'), forgiven = byType(mine, 'forgiven');
  let covered = paid + forgiven, payBy = '';
  for (const e of sortNewest(mine.filter(x => x.type === 'borrow')).reverse()) { // what was paid back covers the oldest loan first
    covered -= e.amount;
    if (covered < -0.5 && e.payBy && (!payBy || e.payBy < payBy)) payBy = e.payBy;
  }
  return { borrowed, paid, forgiven, owed: borrowed - paid - forgiven, payBy, entries: mine };
}
const borrowedOutstanding = () => sum(db.people, p => borrowSummary(p).owed);
const lenders = () => db.people.map(p => ({ p, s: borrowSummary(p) })).filter(x => x.s.entries.length).sort((a, b) => b.s.owed - a.s.owed);
const owedPeople = () => lenders().filter(x => x.s.owed > 0.5).map(x => x.p);
/** People to show under Lending: everyone except those money was only borrowed from. */
const isBorrowerOnly = p => { const mine = db.entries.filter(e => e.personId === p.id); return mine.length > 0 && mine.every(e => BORROW_TYPES.includes(e.type)); };

/** In "Due now" and the phone reminders, see OTHER_DUES in recurring.js. */
OTHER_DUES.push(() => lenders().filter(x => x.s.owed > 0.5 && x.s.payBy).map(({ p, s }) => ({
  name: `Pay back ${p.name}`, emoji: '🙋', date: s.payBy, from: dayBefore(s.payBy, BORROW_REMIND_DAYS), amount: money(s.owed), attr: `data-payback="${esc(p.id)}"`, word: 'Pay back' })));

const payByText = date => { const n = daysUntil(date); return `Pay back by ${fullDate(date)}${n < 0 ? ' <span class="bad">(late)</span>' : ''}`; };

/** On the Savings tab. `section` and `row` draw it like the other lists there. */
const borrowSection = (section, row) => section('Borrowed', '<button class="link-btn" data-new="borrow">+ Borrow</button>', lenders().map(({ p, s }) =>
  row(`data-lender="${esc(p.id)}"`, '🙋', esc(p.name), s.owed > 0.5 && s.payBy ? payByText(s.payBy) : `Paid back ${secretText(s.paid)} of ${secretText(s.borrowed)}`,
    `${secret(s.owed, { neg: false })}<div class="small muted">${s.owed > 0.5 ? 'you owe' : 'settled'}</div>`)), 'You have not borrowed from anyone.');

function lenderDetail(id, scroll = 0) {
  const p = db.people.find(x => x.id === id); if (!p) return;
  const s = borrowSummary(p);
  const owes = s.owed > 0.5;
  openSheet(`${sheetHead(esc(p.name), sheetEye() + '<button type="button" class="link-btn" data-rename>Rename</button>')}
    ${leadFigure('You owe', veil(Math.max(0, s.owed)), s.borrowed ? (s.paid + s.forgiven) / s.borrowed : null, `Paid back ${veil(s.paid)} of ${veil(s.borrowed)}`, owes && s.payBy ? payByText(s.payBy) : '')}
    ${s.forgiven ? factRow('Let go', veil(s.forgiven)) : ''}
    ${historyList(s.entries)}
    ${owes ? '<button class="btn secondary" data-forgiven style="margin-top:12px">They let me keep the rest</button>' : ''}
    <div class="sheet-foot two">${(owes ? ['payback', 'borrow'] : ['borrow']).map((a, i) => `<button class="btn ${i ? 'secondary' : ''}" data-act="${a}">${a === 'borrow' ? 'Borrow more' : 'Pay back'}</button>`).join('')}</div>`, el => {
    el.scrollTop = scroll;
    openedDetail = () => lenderDetail(id, el.scrollTop);
    el.onclick = ev => {
      const b = ev.target.closest('button,[data-edit]'); if (!b) return;
      if ('close' in b.dataset) { closeSheet(); return; }
      if ('eye' in b.dataset) return; // see toggleAmounts
      if ('rename' in b.dataset) { const n = prompt('Name', p.name); if (n && n.trim()) { p.name = n.trim().slice(0, 60); persist(); render(); lenderDetail(id); } return; }
      if ('forgiven' in b.dataset) {
        if (!confirm(`Mark ${money(s.owed)} as let go by ${p.name}? It counts as other income this month.`)) return;
        db.entries.push({ id: uid(), type: 'forgiven', action: 'forgiven', amount: s.owed, date: today(), personId: id, note: '', createdAt: new Date().toISOString(), origin: 'manual' });
        persist(); render(); lenderDetail(id); toast('Settled');
        return;
      }
      sheetParent = () => lenderDetail(id);
      if (b.dataset.edit) entryForm(db.entries.find(e => e.id === b.dataset.edit));
      else entryForm(null, { action: b.dataset.act, personId: id, amount: b.dataset.act === 'payback' ? String(s.owed) : '' });
    };
  });
}

/** The pay-back date in the entry form. */
const payByField = st => `<div class="field"><label for="f-payby">Pay back by (optional)</label><input type="date" id="f-payby" value="${esc(st.payBy || '')}"></div>
  <p class="hint">Not counted as income. With a date, you get a reminder ${BORROW_REMIND_DAYS} days before.</p>`;

function forgivenEdit(e) {
  openSheet(`${sheetHead('Loan let go')}
    <p>${esc(personById(e.personId).name)} · ${money(e.amount)} · ${esc(prettyDate(e.date))}</p>
    <p class="hint">Deleting this puts the amount back into what you owe.</p>
    <button class="btn danger" data-del>Delete</button>`, s => {
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if ('close' in b.dataset) closeSheet();
      else if (confirm(`Delete this? ${CAN_RESTORE}`)) { moveToTrash('entry', e); persist(); closeSheet(); render(); toast('Moved to Recently deleted'); }
    };
  });
}
