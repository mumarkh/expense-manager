'use strict';
/* ---------------- Entries from before the app ----------------
   Money lent, borrowed, or moved in a committee or investment before the start date is already in the starting
   balances. Such an entry has `before: true` and no account: it counts in what is owed, the committee, the investment,
   net worth and zakat, but never in a balance or in a month's figures (see inRange, netChange and flows in app.js).
   `before: false` means the person said it was not in the starting balance, so it is not asked about again.
   Loaded before app.js, so nothing here may use app.js until something is called. */

const BEFORE_TYPES = ['lend', 'repay', 'borrow', 'payback', 'committee_pay', 'committee_receive', 'invest', 'divest'];
const startDay = () => db.settings.openingDate || today();

/** Whether the entry form `st` shows the switch, and whether it is on. On by default only for a new entry from an earlier day. */
function beforeChoice(st, type, existing) {
  const kept = existing?.before === true && st.date === existing.date; // the start date may have been changed since
  const can = BEFORE_TYPES.includes(type) && isValidDate(st.date) && (st.date <= startDay() || kept);
  return { can, on: can && (st.before ?? (!existing && st.date < startDay())) };
}
const beforeSwitch = ({ can, on }) => (can ? `<div class="grow"><div class="title" id="f-before-name">Already in my starting balance</div>
  <div class="small muted">${on ? 'Your bank and cash stay the same.' : `Turn on if your balance of ${esc(fullDate(startDay()))} already included this.`}</div></div>
  <button type="button" class="switch" role="switch" aria-checked="${on}" aria-labelledby="f-before-name" data-before></button>` : '');

/** Entries dated before the start date that still change a balance, and that the person has not been asked about. */
const uncheckedBefore = () => db.entries.filter(e => BEFORE_TYPES.includes(e.type) && e.before === undefined && e.accountId && e.date < startDay());

/** On the Savings tab, only while there is something to check. */
function beforeNotice() {
  const n = uncheckedBefore().length;
  return n ? `<div class="card section"><ul class="list"><li class="tap" data-oldentries><div class="emoji">🕰️</div>
    <div class="grow"><div class="area-name">Entries from before the app</div><div class="small muted">${n === 1 ? '1 entry changes' : `${n} entries change`} your balances. Check if that is right.</div></div>
    <span class="muted">›</span></li></ul></div>` : '';
}

function beforeSheet() {
  const groups = new Map(); // a committee's installments are one choice
  for (const e of sortNewest(uncheckedBefore()).reverse()) {
    const key = e.type === 'committee_pay' ? 'c:' + e.committeeId : 'e:' + e.id;
    if (!groups.has(key)) groups.set(key, { on: true, entries: [] });
    groups.get(key).entries.push(e);
  }
  if (!groups.size) return;
  const rows = [...groups.values()], picked = () => rows.filter(g => g.on).flatMap(g => g.entries);
  const touched = [...new Set(rows.flatMap(g => g.entries.map(e => e.accountId)))].filter(id => db.accounts.some(a => a.id === id));
  const balances = () => { const list = picked(); return touched.map(id => { const now = accountBalance(id), then = now - sum(list, e => delta(e, id));
    return factRow(esc(accById(id).name), veil(then), `now ${veil(now)}`); }).join(''); };
  openSheet(`${sheetHead('Entries from before the app', sheetEye())}
    <p class="hint" style="margin-top:0">These are dated before ${esc(fullDate(startDay()))}, but they change your balances. Turn off any that were not in your starting balance.</p>
    <ul class="list">${rows.map((g, i) => {
      const e = g.entries[0], n = g.entries.length, t = entryTitle(e), last = g.entries[n - 1], total = sum(g.entries, netChange);
      return `<li><div class="emoji">${esc(t.emoji)}</div><div class="grow"><div class="entry-name" id="b-n-${i}">${esc(t.name)}${n > 1 ? `, ${n} installments` : ''}</div>
        <div class="small muted">${esc(fullDate(e.date))}${n > 1 ? ` to ${esc(fullDate(last.date))}` : ''} · <span class="nowrap">${total < 0 ? '−' : '+'}${veil(Math.abs(total))}</span></div></div>
        <button type="button" class="switch" role="switch" aria-checked="true" aria-labelledby="b-n-${i}" data-group="${i}"></button></li>`; }).join('')}</ul>
    <div class="form-label detail-label">Balances after saving</div><div id="b-after" aria-live="polite">${balances()}</div>
    <div class="sheet-foot"><button type="button" class="btn" data-save>Save</button></div>`, s => {
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if ('close' in b.dataset) closeSheet();
      else if (b.dataset.group) {
        const g = rows[b.dataset.group]; g.on = !g.on;
        b.setAttribute('aria-checked', String(g.on)); s.querySelector('#b-after').innerHTML = balances();
      } else if ('save' in b.dataset) {
        const was = new Map(rows.flatMap(g => g.entries.map(e => [e.id, e]))), on = new Set(picked().map(e => e.id));
        db.entries = db.entries.map(e => {
          if (!was.has(e.id)) return e;
          const { accountId, ...rest } = e;
          return on.has(e.id) ? { ...rest, before: true } : { ...e, before: false };
        });
        persist(); closeSheet(); render();
        toast(on.size ? 'Balances corrected' : 'Kept as they were', () => { db.entries = db.entries.map(e => was.get(e.id) || e); persist(); return 'Changes undone'; });
      }
    };
  });
}

/* ---------------- A committee that began before the app ----------------
   Its form also asks what was paid and received by the start date, and saves that as entries with `before: true`. */

const committeeBeforeFields = () => `<div id="m-old" class="old-part" hidden>
  <div class="title" id="m-old-title"></div><p class="hint">Already in your starting balance, so your bank and cash stay the same.</p>
  <div class="row"><div class="field grow"><label for="m-paid">Installments paid</label><input id="m-paid" inputmode="numeric" maxlength="3"></div>
    <div class="field grow"><label for="m-got">Payout received</label><input id="m-got" data-money inputmode="decimal" placeholder="Rs 0"></div></div>
  <p class="hint" id="m-old-sum" aria-live="polite"></p></div>`;

/** Runs those fields in the committee form `s`. Figures are suggested from the months until they are typed over,
    but only for a new committee: renaming one must not add entries nobody asked for. */
function committeeBefore(s, existing) {
  const at = id => s.querySelector('#m-' + id), typed = new Set(existing ? ['m-paid', 'm-got'] : []), whole = v => (/^\s*\d+\s*$/.test(v) ? Number(v) : NaN);
  // Not when its old entries are already there, or they would be counted twice.
  const recorded = existing && db.entries.some(e => e.committeeId === existing.id && (e.before === true || e.date < startDay()));
  const first = startDay().slice(0, 7);
  const applies = () => !recorded && isValidMonth(at('start').value) && at('start').value < first;
  const show = ev => {
    if (ev && ['m-paid', 'm-got'].includes(ev.target.id)) typed.add(ev.target.id);
    at('old').hidden = !applies(); if (at('old').hidden) return;
    at('old-title').textContent = `Before you started the app (${fullDate(startDay())})`;
    const start = at('start').value, months = whole(at('months').value) || 0, turn = whole(at('turn').value) || 1, each = parseAmount(at('inst').value) || 0;
    let gone = 0; while (gone < months && addMonths(start, gone) < first) gone++;
    if (!typed.has('m-paid')) at('paid').value = gone;
    if (!typed.has('m-got')) at('got').value = turn <= gone && each ? withCommas(String(round2(each * months))) : '';
    const none = !at('paid').value && !at('got').value, paid = whole(at('paid').value || '0'), got = parseSigned(at('got').value || '0'), net = paid * each - got;
    at('old-sum').textContent = none || !each || !(paid <= months) || got === null ? '' : `${paid} of ${months} paid. ${net < 0 ? `You still have ${money(-net)} to pay back.` : `Your money in it: ${money(net)}.`}`;
  };
  /** The entries to add for committee `c`, or null when a figure is wrong. */
  const entries = c => {
    if (!applies()) return [];
    const paid = whole(at('paid').value || '0'), got = parseSigned(at('got').value || '0');
    if (!(paid <= c.months)) { toast(`Installments paid can be 0 to ${c.months}`); at('paid').focus(); return null; }
    if (got === null || got < 0) { toast('Check the payout received'); at('got').focus(); return null; }
    const day = n => { const d = addMonths(c.startMonth, n) + '-01'; return d < startDay() ? d : startDay(); };
    const make = (type, action, amount, date) => ({ id: uid(), type, action, amount, date, note: '', committeeId: c.id, before: true, createdAt: new Date().toISOString(), origin: 'manual' });
    return [...Array.from({ length: paid }, (_, i) => make('committee_pay', 'cpay', c.installment, day(i))), ...(got ? [make('committee_receive', 'cpayout', got, day(c.payoutTurn - 1))] : [])];
  };
  return { show, entries };
}
