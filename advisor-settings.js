'use strict';
/* ---------------- Advisor settings, and its monthly reminder ----------------
   Opened from the Advisor page, because the Settings list must fit a phone without scrolling.
   db.advice.safe: months of spending the accounts should cover, saved only when it is not SAFE_MONTHS.
   db.advice.remind: false when the reminder on the 1st is off.
   Loaded before app.js, so nothing here may use app.js until something is called. */

const SAFE_CHOICES = [1, 2, 3, 6];
const PLAN_REMINDERS = 3; // months ahead for which Android is given the reminder
const safeMonths = () => db.advice.safe || SAFE_MONTHS;

function cleanAdviceSettings(a) {
  const out = {};
  if (SAFE_CHOICES.includes(a.safe) && a.safe !== SAFE_MONTHS) out.safe = a.safe;
  if (a.remind === false) out.remind = false;
  return out;
}

/** "Your plan is ready" on the 1st, once a full month has been recorded. See reminderPlan() in recurring.js. */
OTHER_NOTICES.push(() => {
  if (db.advice.remind === false || !db.entries.length) return [];
  const start = trackingStart(), first = addMonths(start.slice(0, 7), start.slice(8) === '01' ? 1 : 2), now = today().slice(0, 7);
  return Array.from({ length: PLAN_REMINDERS }, (_, i) => addMonths(now, i)).filter(ym => ym >= first)
    .map(ym => ({ day: ym + '-01', title: `Your plan for ${monthName(ym)} is ready`, body: 'Open Expense Manager and tap Advisor to see it.' }));
});

function advisorSettingsPage() {
  const safe = safeMonths();
  return `<div class="card">
      <div class="field"><label>Money in your accounts should cover</label><div class="chips">${SAFE_CHOICES.map(n => `<button type="button" class="chip ${n === safe ? 'active' : ''}" aria-pressed="${n === safe}" data-safe="${n}">${n} ${n === 1 ? 'month' : 'months'}</button>`).join('')}</div></div>
      <p class="hint">Months of your usual spending. Three to six is a common choice.</p>
      ${NATIVE ? `<div class="row lock-row"><div class="grow"><div class="set-name" id="a-remind">Remind me on the 1st</div><div class="small muted">When the plan for the new month is ready</div></div>
        <button type="button" class="switch" role="switch" aria-checked="${db.advice.remind !== false}" aria-labelledby="a-remind" data-remindplan></button></div>
        ${db.advice.remind === false ? '' : reminderNote()}` : '<p class="small muted">The Android app can also remind you on the 1st, when the plan for the new month is ready.</p>'}
    </div>`;
}
function mountAdvisorSettings(el) {
  el.addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.safe) {
      const n = Number(b.dataset.safe);
      if (n === SAFE_MONTHS) delete db.advice.safe; else db.advice.safe = n;
      persist(); render(); toast('Saved');
    } else if ('remindplan' in b.dataset) {
      if (db.advice.remind === false) { delete db.advice.remind; persist(); render(); allowReminders().then(() => render()); }
      else { db.advice.remind = false; persist(); render(); }
    } else if ('notify' in b.dataset) allowReminders().then(ok => { render(); toast(ok ? 'Phone notifications are on' : 'Allow notifications for Expense Manager in Android settings'); });
  });
}
