'use strict';

/* ============================================================
   Backup: save a file on this device, share a copy elsewhere, or
   restore a file.

   When the last backup was made is kept outside `db`, because it is
   about this device and must not travel inside a backup file.

   Loaded before app.js (Home needs it on the first draw), so nothing
   here may use app.js while loading, only inside functions.
   ============================================================ */

const BACKUP_REMIND_DAYS = 30;
const BACKUP_LATER_DAYS = 7;
const MAX_BACKUP_BYTES = 20 * 1024 * 1024;

const BackupLog = {
  key: 'expense-manager-v1-backup',
  /** { at, how: 'saved' | 'shared' | 'file' | 'drive', later } where at and later are times, or '' when there is none. */
  get() {
    let d;
    try { d = JSON.parse(localStorage.getItem(this.key)); } catch (e) { /* treated as empty */ }
    if (!isObj(d)) d = {};
    return { at: stamp(d.at), how: ['saved', 'shared', 'file', 'drive'].includes(d.how) ? d.how : 'saved', later: stamp(d.later) };
  },
  set(d) { try { localStorage.setItem(this.key, JSON.stringify(d)); } catch (e) { console.error('Could not note the backup', e); } },
  done(how, at = new Date().toISOString()) { this.set({ at, how, later: '' }); },
};

const daysSince = time => Math.max(0, Math.round((parseDate(today()) - parseDate(isoDate(new Date(time)))) / 864e5));
const agoText = n => (n === 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`);
const fullDate = date => `${shortDate(date)} ${date.slice(0, 4)}`;
const deviceWord = () => (NATIVE || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'phone' : 'computer');

/* ---------------- Screens ---------------- */

function backupCard() {
  const log = BackupLog.get(), dev = deviceWord();
  const how = { saved: `saved on this ${dev}`, shared: 'shared', file: 'the file you restored', drive: 'in your Google Drive' }[log.how];
  return `<div class="card" id="backup-card">
        <ul class="list"><li><div class="emoji">🛟</div><div class="grow">
          <div class="title">Last backup: ${log.at ? agoText(daysSince(log.at)) : 'none yet'}</div>
          <div class="small muted">${log.at ? `${fullDate(isoDate(new Date(log.at)))} · ${how}` : `${entriesText(db.entries.length)} on this ${dev}`}</div></div></li></ul>
        <button class="btn" data-export>Save backup</button>
        <p class="small muted btn-note">${NATIVE || window.showSaveFilePicker ? `Puts a file on this ${dev}. You choose the folder.` : `Puts a file in the downloads on this ${dev}.`}</p>
        ${canShareBackup() ? `<button class="btn secondary" data-share>Share backup</button>
        <p class="small muted btn-note">Sends a copy to Google Drive, email or WhatsApp.</p>`
    : '<p class="small muted btn-note">This browser cannot share files. To keep a copy elsewhere, save a backup and upload it to Google Drive.</p>'}
        <button class="btn secondary" data-import>Restore backup</button>
        <p class="small muted btn-note">Asks for a backup file, and shows what is in it first.</p>
        <input type="file" id="import-file" hidden>
        <p class="small muted" style="margin:0">${statementMail ? 'A copy of the monthly statement is kept in your Google account until it is emailed. ' : ''}Anyone who has a backup file can read it, so share it only with yourself.</p>
      </div>`;
}

/** Entries added after the last backup, or all of them when there was none. */
function entriesSinceBackup() {
  const { at } = BackupLog.get();
  return at ? db.entries.filter(e => e.createdAt && Date.parse(e.createdAt) > Date.parse(at)).length : db.entries.length;
}

/** Home: shown when nothing was backed up for 30 days and there is something new to lose. */
function backupReminder() {
  const drive = driveWarning();
  if (drive) return drive;
  const { at, later } = BackupLog.get(), waiting = entriesSinceBackup();
  if (!waiting || (later && daysSince(later) < BACKUP_LATER_DAYS)) return '';
  const since = at || db.entries.map(e => e.createdAt).filter(Boolean).sort()[0];
  if (!since || daysSince(since) < BACKUP_REMIND_DAYS) return '';
  return `<div class="card" id="backup-reminder">
        <div class="row"><div class="emoji">🛟</div><div class="grow"><div class="title entry-name">Time for a backup</div>
          <div class="small muted">${at ? `Your last one was ${agoText(daysSince(at))}. ${entriesText(waiting)} ${waiting === 1 ? 'is' : 'are'} not in it.`
    : `There is no backup yet. ${entriesText(waiting)} would be lost with this ${deviceWord()}.`}</div></div></div>
        <div class="btn-row"><button class="btn" data-export>Back up now</button><button class="btn secondary" data-backuplater>Later</button></div>
      </div>`;
}
function backupLater() {
  BackupLog.set({ ...BackupLog.get(), later: new Date().toISOString() });
  render(); toast(`You will be reminded again in ${BACKUP_LATER_DAYS} days`);
}

/* ---------------- Save and share ---------------- */

const backupJson = () => JSON.stringify({ app: 'expense-manager', ...db, exportedAt: new Date().toISOString() }, null, 2);
const backupName = () => `expense-backup-${today()}.json`;
const backupFailed = (what, e) => alert(`Could not ${what} the backup: ${e && e.message ? e.message : e}`);

/**
 * Saves a file where the person chooses, or in the browser's downloads.
 * Resolves to { name, where, onDevice }, or null if it was cancelled or failed.
 */
async function saveBackup() {
  const json = backupJson(), name = backupName();
  let saved = null;
  try { saved = NATIVE ? await saveBackupNative(json, name) : await saveBackupWeb(json, name); }
  catch (e) { backupFailed('save', e); }
  if (saved) { BackupLog.done(saved.onDevice ? 'saved' : 'shared'); render(); }
  return saved;
}

const BACKUP_FILE = { description: 'Expense Manager backup', mime: 'application/json', ext: '.json' };

/** Also saves the monthly report (report-pdf.js), with its own `type`. */
async function saveBackupWeb(json, name, type = BACKUP_FILE) {
  if (window.showSaveFilePicker) {
    let handle;
    try { handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: type.description, accept: { [type.mime]: [type.ext] } }] }); }
    catch (e) { if (e.name === 'AbortError') return null; } // any other problem: download instead
    if (handle) {
      const out = await handle.createWritable();
      await out.write(json); await out.close();
      return { name: handle.name, where: 'saved in the folder you chose', onDevice: true };
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], { type: type.mime })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return { name, where: 'look for it in your downloads', onDevice: true };
}

// The page cannot write outside the app, so BackupFilePlugin.java asks Android for a place
// and copies the file there from the app's cache.
async function saveBackupNative(json, name) {
  const fs = nativePlugin('Filesystem'), files = nativePlugin('BackupFile');
  if (!fs || !files) throw new Error('not available on this device');
  await fs.writeFile({ path: name, data: json, directory: 'CACHE', encoding: 'utf8' });
  const r = await files.save({ name });
  if (r.status !== 'saved') return null;
  return { name: r.name || name, where: 'saved in the folder you chose', onDevice: r.onDevice !== false };
}

/** The Save button: afterwards, suggests keeping a copy somewhere else too. */
async function saveBackupFlow() {
  const saved = await saveBackup();
  if (!saved) return;
  const dev = deviceWord(), suggest = saved.onDevice && canShareBackup();
  openSheet(`<h3>✓ Backup saved</h3>
    <p><b class="file-name">${esc(saved.name)}</b><br><span class="small muted">${entriesText(db.entries.length)} · ${saved.where}</span></p>
    ${saved.onDevice ? `<p>This file is only on this ${dev}. If the ${dev} is lost, the backup is lost too.</p>` : ''}
    ${suggest ? '<button class="btn" data-sharecopy>Share a copy too</button>' : ''}
    <button class="btn ${suggest ? 'secondary' : ''}" data-close style="margin-top:8px">Done</button>`, s => {
    s.onclick = async ev => {
      if (ev.target.closest('[data-close]')) closeSheet();
      else if (ev.target.closest('[data-sharecopy]') && await shareBackup()) closeSheet();
    };
  });
}

// Browsers only share some file types, and .json is not one of them, so the browser version shares a .txt.
const shareFile = json => new File([json], backupName().replace(/json$/, 'txt'), { type: 'text/plain' });
function canShareBackup() {
  if (NATIVE) return !!(nativePlugin('Share') && nativePlugin('Filesystem'));
  try { return !!(navigator.canShare && navigator.canShare({ files: [shareFile('{}')] })); } catch (e) { return false; }
}

/** Opens the share screen. Resolves to true once the file was handed over. */
async function shareBackup() {
  const json = backupJson(), title = 'Expense Manager backup';
  try {
    if (NATIVE) {
      const { uri } = await nativePlugin('Filesystem').writeFile({ path: backupName(), data: json, directory: 'CACHE', encoding: 'utf8' });
      await nativePlugin('Share').share({ title, files: [uri], dialogTitle: 'Share backup' });
    } else await navigator.share({ files: [shareFile(json)], title });
  } catch (e) {
    if (e?.name !== 'AbortError' && !/cancel/i.test(String(e?.message))) backupFailed('share', e);
    return false;
  }
  BackupLog.done('shared'); render(); toast('Backup shared');
  return true;
}

/* ---------------- Restore ---------------- */

async function importBackup(file) {
  if (file.size > MAX_BACKUP_BYTES) { alert('This file is too large to be an Expense Manager backup.'); return; }
  let raw, data;
  try { raw = JSON.parse(await file.text()); data = Store.normalize(raw); }
  catch (e) { alert('This file is not a valid Expense Manager backup.'); return; }
  restoreSheet(file.name, raw, data);
}

/** Shows what is in the file next to what is on the device, before anything is replaced. */
function restoreSheet(name, raw, data) {
  const given = Array.isArray(raw.entries) ? raw.entries.length : 0;
  const skipped = (Number(raw.version) || 1) >= 2 ? given - data.entries.length : 0;
  const made = stamp(raw.exportedAt) || stamp(raw.updatedAt), age = made ? daysSince(made) : 0;
  const ids = new Set(data.entries.map(e => e.id)), missing = db.entries.filter(e => !ids.has(e.id)).length;
  const latest = d => (d.entries.length ? fullDate(d.entries.reduce((m, e) => (e.date > m ? e.date : m), '')) : 'None');
  const row = (label, a, b) => `<tr><th scope="row">${label}</th><td>${a}</td><td>${b}</td></tr>`;
  const old = age ? `This backup is ${age} ${age === 1 ? 'day' : 'days'} old. ` : '';
  openSheet(`<h3>Restore this backup?</h3>
    <p class="hint file-name">${esc(name)}</p>
    <table class="compare-table"><thead><tr><td></td><th scope="col">Backup file</th><th scope="col">On this ${deviceWord()}</th></tr></thead><tbody>
      ${row('Date', made ? fullDate(isoDate(new Date(made))) : 'Unknown', 'Today')}
      ${row('Entries', data.entries.length, db.entries.length)}
      ${row('Latest entry', latest(data), latest(db))}</tbody></table>
    ${missing ? `<p class="warn restore-warn">⚠️ ${old}${entriesText(missing)} on this ${deviceWord()} ${missing === 1 ? 'is' : 'are'} not in it.</p>` : ''}
    ${skipped > 0 ? `<p class="warn restore-warn">${skipped} unreadable ${skipped === 1 ? 'entry' : 'entries'} in the file will be left out.</p>` : ''}
    <p class="small muted">It replaces everything on this ${deviceWord()}.${hasData(db) ? ` What you have now is kept in Recently deleted for ${KEEP_DAYS} days.` : ''}</p>
    <button class="btn" data-dorestore>Restore backup</button>
    <button class="btn secondary" data-close style="margin-top:8px">Cancel</button>`, s => {
    s.onclick = ev => {
      if (ev.target.closest('[data-close]')) closeSheet();
      else if (ev.target.closest('[data-dorestore]') && replaceData(data, made)) { closeSheet(); render(); toast('Backup restored'); }
    };
  });
}

function replaceData(data, made) {
  const before = db, copies = SafetyCopies.all();
  if (hasData(before) && !SafetyCopies.add(before, 'restore') && !confirm(`There is no room on this ${deviceWord()} to keep a copy of what you have now. Restore anyway? This cannot be undone.`)) return false;
  if (!data.settings.theme && before.settings.theme) data.settings.theme = before.settings.theme; // older backups have no theme
  db = data;
  if (!persist()) {
    db = before; SafetyCopies.set(copies); persist();
    alert('There is not enough space to restore this backup. Nothing was changed.');
    return false;
  }
  // The file itself is a backup of what is in the app now.
  const { at } = BackupLog.get();
  if (made && Date.parse(made) <= Date.now() && (!at || Date.parse(made) > Date.parse(at))) BackupLog.done('file', made);
  applyTheme();
  return true;
}
