/**
 * Expense Manager: monthly statement by email.
 *
 * This runs in your own Google account. The app sends it your statement each time your entries change,
 * and on the 1st of the next month it emails the finished statement to you. It can send email as you
 * and run on a schedule. It cannot read your email or your files.
 *
 * Setup: Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 * Then paste the web app link into the app: Settings > Monthly statement.
 * The link works like a password, so don't share it.
 */

var PART = 8000; // Google allows 9 KB per saved value, so a statement is saved in parts
var MOST = 200000; // and 500 KB in all, for two months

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
      props.deleteAllProperties();
      removeTriggers();
      return reply({ ok: true });
    }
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
