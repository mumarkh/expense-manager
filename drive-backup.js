'use strict';
/* ---------------- Automatic backup to Google Drive ----------------
   Once a day, if something changed, the app sends a backup to the same small script in the user's own
   Google account that emails the monthly statement (google/monthly-statement.gs). The script puts it in a
   folder of the user's Drive and never sends a backup back, so its link cannot be used to read one.
   The connection belongs to this device: it is stored apart from the data and is not in backups.
   Loaded before app.js, so nothing here may use app.js until something is called. */

const DRIVE_KEY = 'expense-manager-drive';
const DRIVE_WARN_DAYS = 3;
const DRIVE_FOLDER = 'Expense Manager backups';

/** { url, device, since: turned on, at: last backup, entries: in it, pending: changes not backed up, later: warning put off } or null when off. */
let driveBackup = null, driveBusy = false, driveError = '', driveChanges = 0;

function loadDriveBackup() {
  try {
    const c = JSON.parse(localStorage.getItem(DRIVE_KEY));
    if (!isObj(c) || !SCRIPT_LINK.test(c.url) || !txt(c.device, 40)) return null;
    return { url: c.url, device: txt(c.device, 40), since: stamp(c.since) || new Date().toISOString(), at: stamp(c.at),
      entries: intIn(c.entries, 0, 1e9, 0), pending: c.pending !== false, later: stamp(c.later) };
  } catch (e) { return null; }
}
function saveDriveBackup() {
  try {
    if (driveBackup) localStorage.setItem(DRIVE_KEY, JSON.stringify(driveBackup));
    else localStorage.removeItem(DRIVE_KEY);
  } catch (e) { console.error('Could not save the Drive backup settings', e); }
}

/** The script answers with a short code when it is the copy from before Drive backups, or when another device uses it. */
function driveProblem(e) {
  const code = (/: (\w+)$/.exec(e.message) || [])[1];
  if (code === 'email' || code === 'action') return { code: 'old', text: 'Your Google script is an older version. Replace it with the new one, as described in the steps.' };
  if (code === 'device') return { code, text: 'Another phone or browser backs up to this folder.' };
  if (/permission|authoriz|DriveApp/i.test(e.message)) return { code: 'permission', text: 'Google has not allowed the script to use your Drive yet. Run "allowDrive" in the script once.' };
  return { code: '', text: e.message };
}

/** Sends one backup. `take` makes this device the one that backs up. Throws if it fails. */
async function sendDriveBackup(c, take = false) {
  const count = db.entries.length;
  await callScript(c.url, { action: 'backup', device: c.device, take, date: today(), entries: count, data: backupJson() });
  Object.assign(c, { at: new Date().toISOString(), entries: count, later: '' });
}

/** Backs up if something changed since the last time and today has none yet. `now` skips the once-a-day rule. An app with nothing in it never sends. */
async function driveSync(now = false) {
  const c = driveBackup;
  if (!c || driveBusy || !hasData(db)) return false;
  if (!now && (!c.pending || (c.at && isoDate(new Date(c.at)) === today()))) return false;
  const seen = driveChanges;
  driveBusy = true; driveError = '';
  if (now) render();
  try { await sendDriveBackup(c); c.pending = driveChanges !== seen; }
  catch (e) { driveError = driveProblem(e).text; }
  driveBusy = false;
  if (c !== driveBackup) return false; // turned off meanwhile
  saveDriveBackup();
  if (!driveError) BackupLog.done('drive', c.at);
  if ($('#drive-warning') || $('#backup-card') || ui.tab === 'settings') render();
  return !driveError;
}

async function driveNow() {
  if (!hasData(db)) { toast('There is nothing to back up yet'); return; }
  if (await driveSync(true)) toast('Backed up to Google Drive');
  else if (driveError) toast('The backup did not work');
}
function driveLater() { driveBackup.later = new Date().toISOString(); saveDriveBackup(); render(); }

document.addEventListener('datasaved', () => {
  if (!driveBackup) return;
  driveChanges++;
  if (!driveBackup.pending) { driveBackup.pending = true; saveDriveBackup(); }
  clearTimeout(driveSync.timer);
  driveSync.timer = setTimeout(driveSync, 5000); // wait for a run of quick entries
});
document.addEventListener('visibilitychange', () => { clearTimeout(driveSync.timer); driveSync(); });
window.addEventListener('online', () => driveSync());
document.addEventListener('DOMContentLoaded', () => { driveBackup = loadDriveBackup(); if (driveBackup) { render(); driveSync(); } });

const timeText = t => { const d = new Date(t); return `${d.getHours() % 12 || 12}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'am' : 'pm'}`; };

/** Home: shown when changes have been waiting for 3 days. */
function driveWarning() {
  const c = driveBackup;
  if (!c || !c.pending || !hasData(db)) return '';
  const days = daysSince(c.at || c.since);
  if (days < DRIVE_WARN_DAYS || (c.later && daysSince(c.later) < 1)) return '';
  return `<div class="card warn-card" id="drive-warning">
        <div class="row" style="align-items:flex-start"><div class="emoji">⚠️</div><div class="grow"><div class="title entry-name">No backup for ${days} days</div>
          <div class="small muted">${driveError ? esc(driveError) + ' ' : ''}Your entries are safe on this ${deviceWord()}, and the app tries again each time you open it.</div></div></div>
        <div class="btn-row"><button class="btn" data-drivenow ${driveBusy ? 'disabled' : ''}>${driveBusy ? 'Backing up…' : 'Try now'}</button><button class="btn secondary" data-drivelater>Later</button></div>
      </div>`;
}

/** On top of the Backup page. */
function driveCard() {
  const c = driveBackup;
  if (!c) return `<div class="card" id="drive-card">
        <h2>Automatic backup</h2>
        <p class="small muted" style="margin-top:0">Keeps a copy in your own Google Drive, once a day when something changed. If you lose this ${deviceWord()}, you can restore from it.</p>
        <button class="btn secondary" data-drivesetup>Set up</button>
      </div>`;
  const row = (emoji, name, sub) => `<li><div class="emoji">${emoji}</div><div class="grow"><div class="title">${name}</div><div class="small muted">${sub}</div></div></li>`;
  return `<div class="card" id="drive-card">
        <h2>Automatic backup</h2>
        <p class="small muted" style="margin-top:0">To Google Drive, once a day when something changed.</p>
        ${driveError ? `<div class="callout"><b>The last try did not work</b><div class="small muted">${esc(driveError)}</div></div>` : ''}
        <ul class="list">
          ${c.at ? row('✅', `Last backup: ${agoText(daysSince(c.at))}, ${timeText(c.at)}`, entriesText(c.entries)) : row('⏳', 'No backup yet', 'The first one is sent when you have entries')}
          ${row('📁', DRIVE_FOLDER, 'A folder in your Google Drive')}
          ${row('🗂️', 'Copies kept', 'Last 7 days, and 1 for each of 12 months')}
        </ul>
        <div class="btn-row"><button class="btn secondary" data-drivenow ${driveBusy ? 'disabled' : ''}>${driveBusy ? 'Backing up…' : 'Back up now'}</button><button class="btn secondary" data-drivesetup>Change</button></div>
        <p class="small muted btn-note" style="margin-bottom:0">To restore, use <b>Restore backup</b> below and pick a file from that folder. Anyone who can open your Drive can read these copies.</p>
      </div>`;
}

/** Set up for the first time, or `guided` again later, it goes one step at a time; otherwise only the link shows. */
function driveForm(guided = !driveBackup) {
  const c = driveBackup, known = statementMail && statementMail.url;
  let script = '';
  // Someone who already has the script (for the monthly statement, or this backup) updates that project instead of making a new one.
  const allow = `Next to <b>Run</b>, choose <b>allowDrive</b>, press <b>Run</b> and allow access. Google warns that it hasn't verified the app, because the script is your own copy.`;
  const steps = known || c ? [
    `Open <b>script.google.com</b> and the project you made ${known ? 'for the monthly statement' : 'before'}. Replace everything there with the new script, and save.`, allow,
    'Choose <b>Deploy</b>, then <b>Manage deployments</b>, the pencil, and under Version <b>New version</b>. Then choose <b>Deploy</b>. The link stays the same.',
  ] : [
    'Open <b>script.google.com</b>, choose <b>New project</b>, replace everything there with the script, and save.', allow,
    'Choose <b>Deploy</b>, then <b>New deployment</b>, and pick the type <b>Web app</b>. Set <b>Execute as</b> to <b>Me</b> and <b>Who has access</b> to <b>Anyone</b>. Then choose <b>Deploy</b>.',
    "Copy the <b>Web app URL</b> and paste it below. Don't share it with anyone.",
  ];
  const last = steps.length + 1; // copying the script comes first; the last step holds the form
  openSheet(`
    <form autocomplete="off" novalidate>
      ${sheetHead('Backup to Google Drive')}
      ${!guided ? '' : `<p class="small muted" data-step="1">A small script in your Google account saves the copies${known ? '. It is the one that emails your monthly statement, and it needs a newer version once' : '. You set it up once'}. It is easiest on a computer.</p>
      <div class="form-label" data-stepname aria-live="polite"></div>
      <div class="step" data-step="1">Copy the script.<button type="button" class="btn secondary" data-copyscript>Copy script</button></div>
      ${steps.map((text, i) => `<div class="step" data-step="${i + 2}">${text}</div>`).join('')}`}
      <div data-step="${last}">
        <div class="field"><label for="g-url">Web app URL</label><input id="g-url" type="url" inputmode="url" autocapitalize="off" spellcheck="false" maxlength="400" value="${esc(c?.url || known || '')}" placeholder="Ends with /exec"></div>
        <p class="hint" id="g-hint" role="alert">The script only uses its own folder, "${DRIVE_FOLDER}", although Google asks for access to your Drive.</p>
        ${c ? `${guided ? '' : '<button type="button" class="btn secondary" data-guide style="margin-bottom:10px">Show the setup steps</button>'}<button type="button" class="btn danger" data-driveoff>Turn off</button>` : ''}
      </div>
      <div class="sheet-foot two">${guided ? STEP_BUTTONS : ''}<button class="btn" type="submit" data-step="${last}">${c ? 'Save and back up' : 'Turn on and back up'}</button></div>
    </form>`, s => {
    const move = guided ? setupSteps(s, last) : null;
    fetch('google/monthly-statement.gs').then(r => r.text()).then(t => { script = t; }).catch(() => {});
    const hint = m => { const h = s.querySelector('#g-hint'); if (h) { h.textContent = m; h.classList.add('bad'); } };
    s.onclick = async ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if ('close' in b.dataset) askCloseSheet();
      else if ('guide' in b.dataset) driveForm(true);
      else if ('stepnext' in b.dataset) move(1);
      else if ('stepback' in b.dataset) move(-1);
      else if ('copyscript' in b.dataset) {
        try { if (!script) throw new Error('not loaded'); await navigator.clipboard.writeText(script); toast('Script copied'); }
        catch (e) { toast('Could not copy the script. Try again in a moment.'); }
      } else if ('driveoff' in b.dataset) {
        if (!confirm('Turn off the automatic backup? The copies already in your Drive stay there.')) return;
        driveBackup = null; driveError = ''; saveDriveBackup();
        closeSheet(); render(); toast('Automatic backup is off');
      }
    };
    s.onsubmit = async ev => {
      ev.preventDefault();
      if (s.querySelector('[type=submit]').hidden) return; // Enter pressed before the last step
      const url = s.querySelector('#g-url').value.trim();
      if (!SCRIPT_LINK.test(url)) return hint('This is not a web app link. It starts with script.google.com and ends with /exec.');
      const next = { url, device: c ? c.device : uid(), since: c ? c.since : new Date().toISOString(), at: '', entries: 0, pending: true, later: '' };
      const btn = s.querySelector('[type=submit]'), label = btn.textContent, seen = driveChanges, some = hasData(db);
      const send = take => (some ? sendDriveBackup(next, take) : callScript(url, { action: 'backup', check: true }));
      btn.disabled = true; btn.textContent = 'Connecting…';
      try {
        try { await send(false); }
        catch (e) {
          if (driveProblem(e).code !== 'device') throw e;
          if (!confirm('Another phone or browser already backs up to this folder. Use this one from now on? The copies already there are kept.')) throw e;
          await send(true);
        }
      } catch (e) { btn.disabled = false; btn.textContent = label; return hint(driveProblem(e).text); }
      next.pending = !some || driveChanges !== seen;
      driveBackup = next; driveError = ''; saveDriveBackup();
      if (some) BackupLog.done('drive', next.at);
      if (btn.isConnected) closeSheet();
      render(); toast(some ? 'Backed up to Google Drive' : 'Automatic backup is on');
    };
  });
}
