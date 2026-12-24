'use strict';
/* ---------------- Emailing it every month ----------------
   A web app cannot send email or wake itself up on the 1st, so a small script in the user's own Google
   account does both (google/monthly-statement.gs). The app keeps that script's copy of this month's and
   last month's statement up to date. The connection belongs to this device, so it is stored apart from
   the data and is not part of backups: the script link works like a password. */

const MAIL_KEY = 'expense-manager-statement';
const SCRIPT_LINK = /^https:\/\/script\.google\.com\/(?:a\/)?macros\/(?:[\w.-]+\/)?s\/[\w-]+\/exec$/;
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/** { url, email, since: first month to send, pending: changes not sent yet, syncedAt } or null when not set up. */
let statementMail = (() => {
  try {
    const c = JSON.parse(localStorage.getItem(MAIL_KEY));
    if (!isObj(c) || !SCRIPT_LINK.test(c.url) || !EMAIL.test(c.email) || !isValidMonth(c.since)) return null;
    return { url: c.url, email: c.email, since: c.since, pending: c.pending !== false, syncedAt: stamp(c.syncedAt) };
  } catch (e) { return null; }
})();
let mailBusy = false, mailError = '', mailTimer = 0, mailChanges = 0;

function saveStatementMail() {
  try {
    if (statementMail) localStorage.setItem(MAIL_KEY, JSON.stringify(statementMail));
    else localStorage.removeItem(MAIL_KEY);
  } catch (e) { console.error('Could not save the statement settings', e); }
}
const refreshStatementCard = () => { if (ui.tab === 'settings') render(); };

/** Sends a request to the user's Google script. Sent as plain text, because Google scripts refuse the check browsers make before sending JSON. */
async function callScript(url, body) {
  let res;
  try { res = await fetch(url, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(60000) }).then(r => r.json()); }
  catch (e) {
    throw new Error(navigator.onLine === false ? 'No internet connection.'
      : 'Could not reach your Google script. Check the link, and that "Who has access" is set to "Anyone".');
  }
  if (!res || res.ok !== true) throw new Error('Google could not do this: ' + txt(res && res.error, 200));
  return res;
}

function statementPayload(ym, email, soFar) {
  const l = statementLayout(monthStatement(ym), { email, soFar });
  return { month: ym, title: l.title, html: statementHtml(l), pdf: statementPdf(l) };
}

/** Saves this month's statement (and last month's, for late entries) with the Google script. Throws if it fails. */
async function pushStatements(c) {
  const month = today().slice(0, 7);
  const months = [addMonths(month, -1), month].filter(ym => ym >= c.since);
  await callScript(c.url, { action: 'save', email: c.email, zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    statements: months.map(ym => statementPayload(ym, c.email)) });
}

/** Brings Google's copy up to date if something changed, or if that has not been done today. */
async function syncStatements() {
  const c = statementMail;
  if (!c || mailBusy) return;
  if (!c.pending && c.syncedAt && isoDate(new Date(c.syncedAt)) === today()) return;
  const seen = mailChanges;
  mailBusy = true;
  try {
    await pushStatements(c);
    c.pending = mailChanges !== seen; // something was entered while sending
    c.syncedAt = new Date().toISOString();
    mailError = '';
  } catch (e) { mailError = e.message; }
  mailBusy = false;
  if (c !== statementMail) return; // changed or disconnected meanwhile
  saveStatementMail();
  refreshStatementCard();
  if (c.pending && !mailError) syncStatements();
}

document.addEventListener('datasaved', () => {
  if (!statementMail) return;
  mailChanges++;
  if (!statementMail.pending) { statementMail.pending = true; saveStatementMail(); }
  clearTimeout(mailTimer);
  mailTimer = setTimeout(syncStatements, 3000); // wait for a run of quick entries
});
// Leaving the app: send now instead of waiting. Coming back or online again: catch up.
document.addEventListener('visibilitychange', () => { clearTimeout(mailTimer); syncStatements(); });
window.addEventListener('online', syncStatements);
syncStatements();

function statementCard() {
  const c = statementMail;
  if (!c) return `
      <div class="card" id="statement-card">
        <p class="small muted" style="margin-top:0">Get last month's account statement by email on the 1st of each month, sent from your own Google account.</p>
        <button class="btn" data-mailsetup>Set up</button>
      </div>`;
  const first = c.since < today().slice(0, 7) ? '' : `The first one arrives on 1 ${monthLabel(addMonths(c.since, 1))}.`;
  const status = mailError ? `<p class="small bad">${esc(mailError)} The app will try again when you next open it.</p>`
    : `<p class="small muted">${c.syncedAt ? `Up to date as of ${esc(new Date(c.syncedAt).toLocaleString())}.` : 'Sending your entries to Google…'} ${first}</p>`;
  return `
      <div class="card" id="statement-card">
        <div class="row between small"><span class="muted">Emailed on the 1st to</span><span class="title">${esc(c.email)}</span></div>
        ${status}
        <div class="btn-row"><button class="btn secondary" data-mailsample ${mailBusy ? 'disabled' : ''}>Send a sample now</button><button class="btn secondary" data-mailsetup>Change</button></div>
      </div>`;
}

async function sendSample() {
  const c = statementMail;
  if (!c || mailBusy) return;
  mailBusy = true; refreshStatementCard();
  toast('Sending…');
  try {
    await callScript(c.url, { action: 'test', email: c.email, statement: statementPayload(today().slice(0, 7), c.email, true) });
    toast(`Sample sent to ${c.email}`);
  } catch (e) { alert(e.message); }
  mailBusy = false; refreshStatementCard();
}

/** Stops the emails and removes Google's copy, without waiting for the answer. */
function forgetStatementMail() {
  const c = statementMail;
  statementMail = null; mailError = ''; clearTimeout(mailTimer); saveStatementMail();
  if (c) callScript(c.url, { action: 'stop' }).catch(() => {});
}

/** Shows the parts of a setup marked data-step one step at a time; the last step holds the form. Returns what moves it on or back. */
function setupSteps(s, total) {
  let step = 1;
  const show = () => {
    s.querySelectorAll('[data-step]').forEach(x => (x.hidden = Number(x.dataset.step) !== step));
    s.querySelector('[data-stepname]').textContent = `Step ${step} of ${total}`;
    s.querySelector('[data-stepback]').hidden = step === 1;
    s.querySelector('[data-stepnext]').hidden = step === total;
  };
  show();
  return by => { step = Math.min(total, Math.max(1, step + by)); show(); };
}
const STEP_BUTTONS = '<button type="button" class="btn secondary" data-stepback>Back</button><button type="button" class="btn" data-stepnext>Next</button>';

function statementForm() {
  const c = statementMail;
  let script = '';
  openSheet(`
    <form autocomplete="off" novalidate>
      ${sheetHead('Monthly statement')}
      ${c ? '' : `<p class="small muted" data-step="1">A small script in your Google account sends the email. It is easiest to set up on a computer. You do this once.</p>
      <div class="form-label" data-stepname aria-live="polite"></div>
      <div class="step" data-step="1">Copy the script.<button type="button" class="btn secondary" data-copyscript>Copy script</button></div>
      <div class="step" data-step="2">Open <b>script.google.com</b>, choose <b>New project</b>, replace everything there with the script, and save.</div>
      <div class="step" data-step="3">Choose <b>Deploy</b>, then <b>New deployment</b>, and pick the type <b>Web app</b>. Set <b>Execute as</b> to <b>Me</b> and <b>Who has access</b> to <b>Anyone</b>.</div>
      <div class="step" data-step="4">Choose <b>Deploy</b> and allow access. Google warns that it hasn't verified the app, because the script is your own copy.</div>
      <div class="step" data-step="5">Copy the <b>Web app URL</b> and paste it below. Don't share it with anyone.</div>`}
      <div data-step="5">
        <div class="field"><label for="m-url">Web app URL</label><input id="m-url" type="url" inputmode="url" autocapitalize="off" spellcheck="false" maxlength="400" value="${esc(c?.url)}" placeholder="Ends with /exec"></div>
        <div class="field"><label for="m-email">Send the statement to</label><input id="m-email" type="email" inputmode="email" autocapitalize="off" spellcheck="false" maxlength="200" value="${esc(c?.email)}" placeholder="Your email address"></div>
        <p class="hint" id="m-hint" role="alert">Your statement figures are kept in your Google account until they are emailed.</p>
        ${c ? '<button type="button" class="btn danger" data-mailoff>Stop the emails</button>' : ''}
      </div>
      <div class="sheet-foot two">
        ${c ? '' : STEP_BUTTONS}
        <button class="btn" type="submit" data-step="5">${c ? 'Save' : 'Connect'}</button>
      </div>
    </form>`, s => {
    if (!c) fetch('google/monthly-statement.gs').then(r => r.text()).then(t => { script = t; }).catch(() => {});
    const hint = m => { const h = s.querySelector('#m-hint'); if (h) { h.textContent = m; h.classList.add('bad'); } };
    // First setup shows one step at a time; the last one holds the form.
    const move = c ? null : setupSteps(s, 5);
    s.onclick = async ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if ('close' in b.dataset) askCloseSheet();
      else if ('stepnext' in b.dataset) move(1);
      else if ('stepback' in b.dataset) move(-1);
      else if ('copyscript' in b.dataset) {
        try { if (!script) throw new Error('not loaded'); await navigator.clipboard.writeText(script); toast('Script copied'); }
        catch (e) { toast('Could not copy the script. Try again in a moment.'); }
      } else if ('mailoff' in b.dataset) {
        if (!confirm('Stop the monthly emails?')) return;
        b.disabled = true;
        try { await callScript(c.url, { action: 'stop' }); }
        catch (e) { if (!confirm(e.message + '\n\nDisconnect this app anyway? Google may still email the last saved statement once.')) { b.disabled = false; return; } }
        statementMail = null; mailError = ''; clearTimeout(mailTimer); saveStatementMail();
        closeSheet(); render(); toast('Monthly emails stopped');
      }
    };
    s.onsubmit = async ev => {
      ev.preventDefault();
      const url = s.querySelector('#m-url').value.trim(), email = s.querySelector('#m-email').value.trim();
      if (!SCRIPT_LINK.test(url)) return hint('This is not a web app link. It starts with script.google.com and ends with /exec.');
      if (!EMAIL.test(email)) return hint('Check the email address.');
      const btn = s.querySelector('[type=submit]'), label = btn.textContent;
      const next = { url, email, since: c ? c.since : today().slice(0, 7), pending: false, syncedAt: '' };
      const seen = mailChanges;
      btn.disabled = true; btn.textContent = 'Connecting…';
      try { await pushStatements(next); }
      catch (e) { btn.disabled = false; btn.textContent = label; return hint(e.message); }
      if (c && c.url !== url) callScript(c.url, { action: 'stop' }).catch(() => {}); // the old script would keep sending
      next.syncedAt = new Date().toISOString(); next.pending = mailChanges !== seen;
      statementMail = next; mailError = ''; saveStatementMail();
      if (btn.isConnected) closeSheet();
      render(); toast('Connected');
    };
  });
}
