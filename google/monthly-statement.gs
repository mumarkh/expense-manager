/**
 * Expense Manager: monthly statement by email, and automatic backup to Google Drive.
 *
 * This runs in your own Google account. The app sends it your statement each time your entries change,
 * and on the 1st of the next month it emails the finished statement to you. If you turn on the automatic
 * backup, the app also sends a copy of your data once a day, which is saved in the Drive folder
 * "Expense Manager backups". Google asks for access to your Drive because of that folder. The script
 * does not open anything else there, and it cannot read your email.
 *
 * Setup: choose allowDrive next to Run, press Run and allow access (only needed for the backup).
 * Then Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 * Then paste the web app link into the app: Settings > Monthly statement, or Settings > Backup.
 * After replacing an older copy of this script: Deploy > Manage deployments > pencil > New version.
 * The link works like a password, so don't share it.
 */

var PART = 8000; // Google allows 9 KB per saved value, so a statement is saved in parts
var MOST = 200000; // and 500 KB in all, for two months
var FOLDER = 'Expense Manager backups';
var DAYS_KEPT = 7; // the last 7 days with a backup, then the last backup of each month
var MONTHS_KEPT = 12;
var BACKUP_FILE = /^expense-backup-(\d{4}-\d{2}-\d{2})(?: \d+)?\.json$/;

function doGet() {
  return ContentService.createTextOutput('Ready. Copy the address of this page into the Expense Manager app: Settings > Monthly statement.');
}

/** Called by the app. Never sends back any figures. */
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var req = JSON.parse(e.postData.contents);
    var props = PropertiesService.getScriptProperties();
    if (req.action === 'stop') {
      props.getKeys().forEach(function (k) { if (k.indexOf('backup') !== 0) props.deleteProperty(k); });
      removeTriggers();
      return reply({ ok: true });
    }
    if (req.action === 'backup') return reply(saveBackup(props, req));
    var email = String(req.email || '');
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) return reply({ ok: false, error: 'email' });

    if (req.action === 'test') {
      sendEmail(email, 'Sample: ' + req.statement.title, req.statement);
      return reply({ ok: true });
    }
    if (req.action === 'save') {
      props.setProperties({ email: email, zone: String(req.zone || 'Asia/Karachi') });
      var sent = props.getProperty('sent') || '';
      req.statements.forEach(function (s) {
        if (/^\d{4}-\d{2}$/.test(s.month) && s.month > sent) saveStatement(props, s);
      });
      ensureTrigger(props);
      return reply({ ok: true, sent: sent });
    }
    return reply({ ok: false, error: 'action' });
  } catch (err) {
    return reply({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/** Runs every morning and sends any finished month that has not been sent. If sending fails, it tries again the next day. */
function sendDueStatements() {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var props = PropertiesService.getScriptProperties();
    var email = props.getProperty('email');
    if (!email) return;
    var thisMonth = Utilities.formatDate(new Date(), props.getProperty('zone'), 'yyyy-MM');
    props.getKeys().filter(function (k) { return k.indexOf('month:') === 0; }).sort().forEach(function (k) {
      var month = k.slice(6);
      if (month >= thisMonth) return;
      var s = readStatement(props, month);
      sendEmail(email, s.title, s);
      props.setProperty('sent', month);
      deleteStatement(props, month);
    });
  } finally {
    lock.releaseLock();
  }
}

/** Run this once by hand, so that Google asks you to allow the use of Drive. */
function allowDrive() {
  backupFolder(PropertiesService.getScriptProperties());
}

/** Saves the backup of a day. One device only: two would keep replacing each other's copies. */
function saveBackup(props, req) {
  if (req.check) { backupFolder(props); return { ok: true }; }
  var device = String(req.device || ''), known = props.getProperty('backupDevice');
  if (!device || !/^\d{4}-\d{2}-\d{2}$/.test(req.date)) return { ok: false, error: 'request' };
  if (known && known !== device && req.take !== true) return { ok: false, error: 'device' };
  var data = JSON.parse(req.data); // a broken copy must not replace a good one
  if (data.app !== 'expense-manager' || !Array.isArray(data.entries)) return { ok: false, error: 'request' };
  var folder = backupFolder(props), name = 'expense-backup-' + req.date, entries = Number(req.entries) || 0;

  var sameDay = backups(folder).filter(function (b) { return b.date === req.date; });
  var file = folder.createFile(name + '.json', req.data, 'application/json');
  file.setDescription(entries + ' entries');
  // The new copy takes the place of today's earlier ones, unless much is missing from it: then both stay.
  var kept = 0;
  sameDay.forEach(function (b) {
    if (known === device && entries * 2 >= (parseInt(b.file.getDescription(), 10) || 0)) b.file.setTrashed(true);
    else kept++;
  });
  if (kept) file.setName(name + ' ' + (kept + 1) + '.json');
  props.setProperty('backupDevice', device);
  removeOldBackups(folder);
  return { ok: true };
}

function backupFolder(props) {
  var id = props.getProperty('backupFolder');
  try { if (id) { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } } catch (e) { /* deleted: use another */ }
  var found = DriveApp.getFoldersByName(FOLDER), folder = null;
  while (!folder && found.hasNext()) { var x = found.next(); if (!x.isTrashed()) folder = x; }
  folder = folder || DriveApp.createFolder(FOLDER);
  props.setProperty('backupFolder', folder.getId());
  return folder;
}

/** The backups in the folder, newest first. Files with other names are never touched. */
function backups(folder) {
  var out = [], files = folder.getFiles();
  while (files.hasNext()) {
    var f = files.next(), m = BACKUP_FILE.exec(f.getName());
    if (m && !f.isTrashed()) out.push({ file: f, date: m[1] });
  }
  return out.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : b.file.getDateCreated() - a.file.getDateCreated(); });
}

/** Moves backups that are no longer needed to Drive's bin, where Google keeps them for another 30 days. */
function removeOldBackups(folder) {
  var days = {}, months = {}, dayCount = 0, monthCount = 0;
  backups(folder).forEach(function (b) {
    var month = b.date.slice(0, 7), keep = days[b.date] === true;
    if (!(b.date in days)) { days[b.date] = dayCount < DAYS_KEPT; if (days[b.date]) { dayCount++; keep = true; } }
    if (!months[month]) { months[month] = true; monthCount++; if (monthCount <= MONTHS_KEPT) keep = true; }
    if (!keep) b.file.setTrashed(true);
  });
}

function sendEmail(to, subject, s) {
  MailApp.sendEmail({ to: to, subject: subject, name: 'Expense Manager', htmlBody: s.html,
    body: s.pdf ? 'Your statement is attached as a PDF.' : 'Open this in an app that shows formatted email to see your statement.',
    attachments: s.pdf ? [Utilities.newBlob(s.pdf, 'application/pdf', s.title + '.pdf')] : [] });
}

function saveStatement(props, s) {
  var zipped = zip({ html: s.html, pdf: s.pdf });
  if (zipped.length > MOST) zipped = zip({ html: s.html }); // too big to keep the PDF: the email itself has everything
  var values = {}, parts = Math.ceil(zipped.length / PART);
  for (var i = 0; i < parts; i++) values['part:' + s.month + ':' + i] = zipped.substr(i * PART, PART);
  values['month:' + s.month] = JSON.stringify({ title: String(s.title), parts: parts });
  deleteStatement(props, s.month);
  props.setProperties(values);
}

function zip(o) {
  return Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(o), 'text/plain')).getBytes());
}

function readStatement(props, month) {
  var info = JSON.parse(props.getProperty('month:' + month)), zipped = '';
  for (var i = 0; i < info.parts; i++) zipped += props.getProperty('part:' + month + ':' + i);
  var blob = Utilities.newBlob(Utilities.base64Decode(zipped), 'application/x-gzip');
  var s = JSON.parse(Utilities.ungzip(blob).getDataAsString('UTF-8'));
  return { title: info.title, html: s.html, pdf: s.pdf };
}

function deleteStatement(props, month) {
  props.getKeys().forEach(function (k) {
    if (k === 'month:' + month || k.indexOf('part:' + month + ':') === 0) props.deleteProperty(k);
  });
}

function ensureTrigger(props) {
  var exists = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'sendDueStatements'; });
  if (!exists) ScriptApp.newTrigger('sendDueStatements').timeBased().everyDays(1).atHour(8).inTimezone(props.getProperty('zone')).create();
}

function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
