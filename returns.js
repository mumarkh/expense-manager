'use strict';
/* ---------------- Yearly return on investments ----------------
   Money put in at different times cannot be judged by its total gain alone, so each investment gets
   the steady yearly rate that would have turned its deposits and withdrawals into its latest value.
   Loaded before app.js, so nothing here may use app.js until something is called. */

const RETURN_MIN_DAYS = 90; // a rate per year means little before this
const VALUE_OLD_DAYS = 30;
const YEAR_DAYS = 365.25;

/** Yearly rate (0.1 = 10%) at which `flows` [{ days: before the valuation, amount: in +, out − }] grow to `value`, or null. */
function yearlyRate(flows, value) {
  const left = r => flows.reduce((s, f) => s + f.amount * (1 + r) ** (f.days / YEAR_DAYS), 0) - value;
  let lo = -0.9999, hi = 1;
  while (left(hi) < 0 && hi < 1e4) hi *= 4;
  if (left(lo) > 0 || left(hi) < 0) return null;
  for (let i = 0; i < 100; i++) { const mid = (lo + hi) / 2; if (left(mid) < 0) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

/**
 * An investment as at the end of the day before `before` (or now): money put in, value, total and yearly return, and its status.
 * Money moved after the last valuation is added to the value, but the return is measured up to that valuation.
 */
function investmentState(inv, before = '9999-12-31') {
  const mine = db.entries.filter(e => e.investmentId === inv.id && e.date < before);
  const signed = e => (e.type === 'invest' ? e.amount : e.type === 'divest' ? -e.amount : 0);
  const vals = db.valuations.filter(v => v.investmentId === inv.id && v.date < before)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const latest = vals[vals.length - 1];
  const later = e => latest && (e.date > latest.date || (e.date === latest.date && e.createdAt > latest.createdAt));
  const invested = sum(mine, signed);
  const current = Math.max(0, latest ? latest.value + sum(mine.filter(later), signed) : invested);
  const gain = current - invested, ret = invested > 0 ? (gain / invested) * 100 : 0;
  const known = mine.filter(e => signed(e) && !later(e));
  const first = known.map(e => e.date).sort()[0];
  const held = latest && first ? daysIn({ start: parseDate(first), end: parseDate(latest.date) }) : 0;
  const rate = db.settings.compareRate ?? null;
  let status = 'new', yearly = null;
  if (latest && invested > 0) {
    if (held < RETURN_MIN_DAYS) status = 'early';
    else {
      const y = yearlyRate(known.map(e => ({ days: daysIn({ start: parseDate(e.date), end: parseDate(latest.date) }), amount: signed(e) })), latest.value);
      yearly = y === null ? null : y * 100;
      const r = yearly ?? ret;
      // Without a rate to compare with, about 1% either way counts as standing still.
      if (rate === null) status = r > 1 ? 'growing' : r < -1 ? 'losing' : 'stagnant';
      else status = gain < -0.5 ? 'losing' : r > rate ? 'growing' : 'stagnant';
    }
  }
  return { invested, current, gain, ret, yearly, held, status, vals, latest, entries: mine };
}

const heldText = days => {
  const months = Math.round(days / (YEAR_DAYS / 12)), y = Math.floor(months / 12), m = months % 12;
  return months < 1 ? `${days} days` : [y && `${y} ${y === 1 ? 'year' : 'years'}`, m && `${m} ${m === 1 ? 'month' : 'months'}`].filter(Boolean).join(' ');
};
const valueAge = s => (s.latest ? daysSince(s.latest.date + 'T12:00:00') : 0);
const valueIsOld = s => s.invested > 0 && s.latest && valueAge(s) > VALUE_OLD_DAYS;

/** The small line under an investment's name. */
function returnText(s) {
  if (s.status === 'new') return s.invested > 0 ? 'Add its value to see the return' : 'Nothing in it now';
  const rate = s.status === 'early' ? `${pct(s.ret)} so far` : s.yearly === null ? `${pct(s.ret)} in total` : `${pct(s.yearly)} a year`;
  return `${rate} · ${valueIsOld(s) ? `<span class="warn">value ${valueAge(s)} days old</span>` : heldText(s.held)}`;
}

/** What Growing, Stagnant and Losing mean, with the rate they are judged against. */
function compareRateRow() {
  const rate = db.settings.compareRate;
  return `<div class="compare-rate"><span class="grow">${rate == null ? 'What would your money earn in a savings account?' : `Compared with <b>${rate}% a year</b>`}</span><button class="link-btn" data-comparerate>${rate == null ? 'Set a rate' : 'Change'}</button></div>
        <p class="small muted">${rate == null ? '<b>Growing</b> gains more than 1% a year, <b>Losing</b> loses more than 1%, and <b>Stagnant</b> is in between.'
    : '<b>Growing</b> beats that rate. <b>Stagnant</b> gains less. <b>Losing</b> is worth less than you put in.'} The return is judged after 3 months.</p>`;
}

/** The figures on an investment's own screen. */
function returnStats(s) {
  const tone = n => (n > 0 ? 'good' : n < 0 ? 'bad' : ''), rate = db.settings.compareRate;
  const note = s.status === 'early' ? 'Too early to tell. It is worked out after 3 months.' : s.status === 'new' ? 'Shown once you add its value.' : `Over ${heldText(s.held)}${rate == null ? '' : `. Your comparison rate is ${rate}%`}`;
  return `${factRow('Return per year', s.yearly === null ? '–' : `<span class="${tone(s.yearly)}">${pct(s.yearly)}</span>`, note)}
    ${factRow(s.gain < 0 ? 'Loss' : 'Gain', `<span class="${tone(s.gain)}">${money(Math.abs(s.gain))}${s.invested > 0 && s.latest ? ` (${pct(s.ret)})` : ''}</span>`, `<span class="badge ${s.status}">${STATUS_LABEL[s.status]}</span>${s.lastChange !== null ? ` ${pct(s.lastChange)} since last update` : ''}`)}
    ${valueIsOld(s) ? `<div class="callout" style="margin-top:12px"><b>Value last updated ${valueAge(s)} days ago</b><div class="small muted">Update it to keep the yearly return right.</div></div>` : ''}`;
}

function compareRateForm() {
  openSheet(`
    ${sheetHead('Rate to compare with')}
    <form autocomplete="off" novalidate>
      <p class="hint" style="margin-top:0">Use what your bank's savings account or National Savings pays in a year. An investment that earns less is shown as Stagnant.</p>
      <div class="field"><label for="r-rate">Percent a year</label><input id="r-rate" inputmode="decimal" placeholder="For example 8" value="${esc(db.settings.compareRate ?? '')}"></div>
      <button class="btn" type="submit">Save</button>
    </form>`, s => {
    s.onclick = ev => { if (ev.target.closest('[data-close]')) askCloseSheet(); };
    s.onsubmit = ev => {
      ev.preventDefault();
      const v = s.querySelector('#r-rate').value.replace(/[%\s]/g, '');
      if (v === '') delete db.settings.compareRate;
      else {
        if (!/^\d*\.?\d+$/.test(v) || Number(v) > 100) { toast('Enter a rate between 0 and 100'); return; }
        db.settings.compareRate = round2(Number(v));
      }
      persist(); closeSheet(); render(); toast('Saved');
    };
  });
}
