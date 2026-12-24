'use strict';
/* ---------------- Zakat helper ----------------
   db.zakat = { date, count: { which groups count }, gold, nisab, taken }. Works out 2.5% of what was owned on the
   zakat date, less debts, when that reaches the nisab the person enters. Figures are always as at the end of that date
   (or today, before it), so paying or spending later does not change them. A payment is ordinary spending in the Charity
   category that also carries `zakatFor`, the date it belongs to. A guide only: the choices are the person's own.
   Loaded before app.js, so nothing here may use app.js until something is called. */

const ZAKAT_RATE = 0.025;
const ZAKAT_REMIND_DAYS = 7;
const ZAKAT_GROUPS = [['accounts', 'Bank accounts and cash'], ['lent', 'Lent out, expected back'], ['committees', 'Paid into committees'],
  ['investments', 'Investments at current value'], ['gold', 'Gold and silver'], ['owed', 'Less: what I owe']];

/** Checks saved or imported zakat settings, like the rest of sanitize() in app.js. */
function cleanZakat(z) {
  if (!isObj(z) || !isValidDate(z.date)) return null;
  const n = v => round2(numIn(v, 0, MAX_AMOUNT, 0)), count = isObj(z.count) ? z.count : {};
  return { date: z.date, count: Object.fromEntries(ZAKAT_GROUPS.map(([k]) => [k, count[k] !== false])), gold: n(z.gold), nisab: n(z.nisab), taken: n(z.taken) };
}

const HIJRI_MONTHS = ['Muharram', 'Safar', 'Rabi al-Awwal', 'Rabi al-Thani', 'Jumada al-Ula', 'Jumada al-Akhira', 'Rajab', 'Shaban', 'Ramadan', 'Shawwal', 'Dhul Qadah', 'Dhul Hijjah'];
let hijriFormat;
/** { d, m, y } in the Islamic calendar, or null where the phone does not know it. */
function hijri(date) {
  try {
    hijriFormat = hijriFormat || new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'numeric', year: 'numeric' });
    if (!hijriFormat.resolvedOptions().calendar.startsWith('islamic')) return null;
    const p = Object.fromEntries(hijriFormat.formatToParts(parseDate(date)).map(x => [x.type, parseInt(x.value, 10)]));
    return p.month >= 1 && p.month <= 12 ? { d: p.day, m: p.month, y: p.year } : null;
  } catch (e) { return null; }
}
const hijriText = date => { const h = hijri(date); return h ? `${h.d} ${HIJRI_MONTHS[h.m - 1]} ${h.y}` : ''; };
/** The same Islamic day a year later: 354 or 355 days on. */
function nextZakatDate(date) {
  const h = hijri(date), day = n => isoDate(addDays(parseDate(date), n));
  if (h) for (const d of [h.d, h.d - 1]) for (let n = 352; n <= 357; n++) { const x = hijri(day(n)); if (x.d === d && x.m === h.m && x.y === h.y + 1) return day(n); }
  return day(354);
}

/** Runs `f` with the entries and values known at the end of `date`, before any zakat for `zakatDate` was paid. */
function asAt(date, zakatDate, f) {
  const now = db;
  db = { ...now, entries: now.entries.filter(e => e.date <= date && e.zakatFor !== zakatDate), valuations: now.valuations.filter(v => v.date <= date) };
  try { return f(); } finally { db = now; }
}

/** The amount of each group on the zakat date. */
function zakatParts(z) {
  const date = z.date < today() ? z.date : today();
  return asAt(date, z.date, () => {
    const committees = db.committees.map(c => committeeSummary(c).net);
    return { accounts: Math.max(0, totalInAccounts()), lent: Math.max(0, lendingOutstanding()), committees: sum(committees, n => Math.max(0, n)), investments: investmentsValue(), gold: z.gold,
      owed: Math.max(0, borrowedOutstanding()) + sum(cards(), a => Math.max(0, cardOwed(a))) + sum(committees, n => Math.max(0, -n)) };
  });
}
function zakatResult(z) {
  const parts = zakatParts(z), on = k => (z.count[k] ? parts[k] : 0);
  const counted = sum(ZAKAT_GROUPS.filter(([k]) => k !== 'owed'), ([k]) => on(k)), less = on('owed'), net = Math.max(0, counted - less);
  const reached = z.nisab > 0 && net >= z.nisab, due = reached ? round2(net * ZAKAT_RATE) : 0;
  const paid = sum(db.entries.filter(e => e.type === 'expense' && e.zakatFor === z.date));
  return { parts, counted, less, net, reached, due, paid, left: Math.max(0, due - z.taken - paid) };
}

/** In "Due now" and the phone reminders, see OTHER_DUES in recurring.js. Once settled, the date a year later counts. */
OTHER_DUES.push(() => {
  const z = db.zakat; if (!z) return [];
  const r = zakatResult(z), settled = z.nisab > 0 && z.date <= today() && r.left < 1;
  const date = settled ? nextZakatDate(z.date) : z.date;
  const from = dayBefore(date, ZAKAT_REMIND_DAYS); // before then, a tap only opens this year's
  return [{ name: 'Zakat', emoji: '🌙', date, from, amount: !settled && z.nisab ? money(r.left) : '', attr: settled && from <= today() ? 'data-zakatnext' : 'data-zakat', word: 'Open' }];
});

/** On the Savings tab, drawn with that screen's `row`. */
function zakatRow(row) {
  const z = db.zakat, r = z && z.nisab ? zakatResult(z) : null;
  const text = !z ? 'Works out 2.5% of what you own on your zakat date.'
    : `${z.date > today() ? 'Your date is' : 'For'} ${esc(fullDate(z.date))}${r ? ` · ${r.reached ? (r.left < 1 ? 'paid' : `${secretText(r.left)} to pay`) : 'below the nisab'}` : ' · enter the nisab'}`;
  return row('data-zakat', '🌙', 'Zakat helper', text, '');
}

const openZakat = () => (db.zakat && db.zakat.nisab ? zakatSheet() : zakatForm());

function zakatForm(preset) {
  const st = { ...(cleanZakat(db.zakat) || cleanZakat({ date: today() })), ...preset };
  const shown = n => (n ? withCommas(String(n)) : '');
  const values = () => { const p = zakatParts(st); return k => (k === 'gold' ? 'Its value on the zakat date' : (k === 'owed' ? '−' : '') + veil(p[k])); };
  openSheet(`<form autocomplete="off" novalidate>${sheetHead('Zakat helper', sheetEye())}
      <div class="field"><label for="z-date">My zakat date</label><input type="date" id="z-date" value="${esc(st.date)}"><p class="hint" id="z-hijri" style="margin:4px 0 0"></p></div>
      <div class="theme-label">Count these</div>
      <ul class="list">${ZAKAT_GROUPS.map(([k, name]) => `<li><div class="grow"><div id="z-n-${k}">${name}</div><div class="small muted" data-value="${k}"></div>
        ${k === 'gold' ? `<input id="z-gold" class="z-gold" data-money inputmode="decimal" placeholder="Rs 0" aria-label="Value of gold and silver" value="${esc(shown(st.gold))}">` : ''}</div>
        <button type="button" class="switch" role="switch" aria-checked="${st.count[k]}" aria-labelledby="z-n-${k}" data-count="${k}"></button></li>`).join('')}</ul>
      <p class="hint" style="margin-top:8px">Leave out gold you already track as an investment. Cars, your home and things you use are not counted.</p>
      <div class="field"><label for="z-nisab">Nisab (threshold)</label><input id="z-nisab" data-money inputmode="decimal" placeholder="Rs 0" value="${esc(shown(st.nisab))}">
        <p class="hint" style="margin:4px 0 0">Zakat is due when you own at least this much. The government figure for Ramadan 1447 (February 2026) was Rs 503,529. Enter this year's figure when it is announced.</p></div>
      <div class="sheet-foot"><button class="btn" type="submit">Work it out</button></div></form>`, s => {
    const refresh = () => {
      const d = s.querySelector('#z-date').value; if (isValidDate(d)) st.date = d;
      const text = values(), h = hijriText(st.date);
      s.querySelectorAll('[data-value]').forEach(el => { el.innerHTML = text(el.dataset.value); });
      s.querySelector('#z-hijri').textContent = h ? `${h}. It can differ by a day where you live.` : '';
    };
    refresh();
    s.querySelector('#z-date').onchange = refresh;
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if ('close' in b.dataset) askCloseSheet();
      else if (b.dataset.count) { const k = b.dataset.count; st.count = { ...st.count, [k]: !st.count[k] }; b.setAttribute('aria-checked', String(st.count[k])); }
    };
    s.onsubmit = ev => {
      ev.preventDefault();
      const d = s.querySelector('#z-date').value, gold = parseSigned(s.querySelector('#z-gold').value), nisab = parseSigned(s.querySelector('#z-nisab').value);
      if (!isValidDate(d)) { toast('Check the date'); return; }
      if (gold === null || gold < 0) { toast('Check the value of gold and silver'); return; }
      if (!nisab || nisab < 0) { toast('Enter the nisab'); s.querySelector('#z-nisab').focus(); return; }
      db.zakat = cleanZakat({ ...st, date: d, gold, nisab });
      persist(); render(); zakatSheet(); allowReminders();
    };
  });
}

function zakatSheet() {
  const z = db.zakat, r = zakatResult(z), early = z.date > today();
  openSheet(`${sheetHead('Your zakat', sheetEye())}
    ${leadFigure('Zakat to pay (2.5%)', veil(r.due), null, r.reached ? `On ${veil(r.net)}, above the nisab of ${money(z.nisab)}` : `None: ${veil(r.net)} is below the nisab of ${money(z.nisab)}`)}
    ${factRow('Counted', veil(r.counted))}${factRow('Less what you owe', veil(r.less))}
    ${r.reached ? `<ul class="list"><li class="tap" data-taken><div class="grow"><div>Already taken by my bank</div><div class="small muted">Tap to change, so you don't pay it twice</div></div><b>${veil(z.taken)}</b><span class="muted">›</span></li></ul>
    ${factRow('Paid so far', veil(r.paid))}${factRow('<b>Left to pay</b>', veil(r.left))}` : ''}
    <p class="small muted">${early ? `As things stand today. Your date is ${esc(fullDate(z.date))}.` : `As on ${esc(fullDate(z.date))}${hijriText(z.date) ? `, ${esc(hijriText(z.date))}` : ''}.`}</p>
    <p class="small muted">A guide only. Scholars differ on committees, investments and debts, so check with someone you trust.</p>
    ${early ? '' : `<button class="btn secondary" data-nextyear>Set next year</button>`}
    <div class="sheet-foot two">${r.left >= 1 ? '<button class="btn" data-payzakat>Record a payment</button>' : ''}<button class="btn secondary" data-change>Change</button></div>`, s => {
    openedDetail = zakatSheet;
    s.onclick = ev => {
      const b = ev.target.closest('button,[data-taken]'); if (!b) return;
      if ('close' in b.dataset) closeSheet();
      else if ('change' in b.dataset) { sheetParent = zakatSheet; zakatForm(); }
      else if ('nextyear' in b.dataset) nextZakat();
      else if ('taken' in b.dataset) {
        const v = prompt('Zakat your bank has already taken', String(z.taken || '')); if (v === null) return;
        const n = parseSigned(v);
        if (n === null || n < 0) { toast('Enter a valid amount: digits only'); return; }
        z.taken = n; persist(); render(); zakatSheet();
      } else if ('payzakat' in b.dataset) {
        sheetParent = zakatSheet;
        const acc = accById(defaultAccountId());
        entryForm(null, { action: acc.kind === 'cash' ? 'spend' : 'sendpay', categoryId: charityCategory().id, amount: String(r.left), note: 'Zakat', zakatFor: z.date });
      }
    };
  });
}

/** The category payments go to, made when there is none yet. */
function charityCategory() {
  let c = db.categories.find(x => x.id === 'charity') || db.categories.find(x => /\b(charity|zakat|sadqa|sadaqah)\b/i.test(x.name));
  if (!c) { c = { id: 'charity', name: 'Charity', emoji: '🤲', color: '#0e9aa7' }; db.categories.push(c); persist(); }
  return c;
}

/** Moves on to the same Islamic date a year later. The nisab changes every year, so it is asked again. */
function nextZakat() {
  const date = nextZakatDate(db.zakat.date);
  if (zakatResult(db.zakat).left >= 1 && !confirm('Part of this zakat is still shown as unpaid. Move on to next year anyway?')) return;
  if (!$('#sheet').hidden) closeSheet();
  db.zakat = { ...db.zakat, date, nisab: 0, taken: 0 };
  persist(); render(); toast(`Next zakat date: ${fullDate(date)}`);
}
