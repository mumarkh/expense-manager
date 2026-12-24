'use strict';
/* Reports > Month > Export as PDF. The month's report in the look of the account statement:
   it starts from the statement's layout (statement.js), adds what the Reports screen shows,
   and is drawn by statement-pdf.js. The PDF is made on the device and goes only where you put it. */

const PDF_FILE = { description: 'PDF document', mime: 'application/pdf', ext: '.pdf' };
const reportName = ym => `expense-report-${ym}.pdf`;
const reportMonth = ym => { const [y, m] = ym.split('-').map(Number); return `${MONTHS_FULL[m - 1]} ${y}`; };

function reportLayout(ym) {
  const s = monthStatement(ym), f = s.flows;
  const last = s.all.items.reduce((d, e) => (e.date > d ? e.date : d), '');
  const l = statementLayout(s, { soFar: last <= today() }); // entries dated ahead belong to the whole month
  const amt = n => (Math.round(n) < 0 ? '-' : '') + numFmt.format(Math.abs(Math.round(n)));
  const share = n => (n / f.spent < .005 ? 'under 1%' : `${Math.round(n / f.spent * 100)}%`);
  const expenses = s.all.items.filter(e => e.type === 'expense');

  const shares = (title, keyOf, nameOf) => {
    const totals = new Map();
    for (const e of expenses) totals.set(keyOf(e), (totals.get(keyOf(e)) || 0) + e.amount);
    return { title, cols: [{ label: '', w: .6 }, { label: 'Share', w: .16, right: true }, { label: 'Spent', w: .24, right: true }],
      rows: [...totals].sort((a, b) => b[1] - a[1]).map(([key, n]) => ({ cells: [nameOf(key), share(n), amt(n)] })) };
  };

  // The statement's sections: accounts, spending blocks (if any), saved and spent, investments (if any), then one list per account.
  const [accounts, ...rest] = l.sections;
  const lists = rest.splice(rest.length - s.accounts.length);
  const spending = rest[0].blocks ? [rest.shift(), ...reportComparison(s.r, amt),
    shares('How you paid', e => e.method || 'other', m => METHOD_LABEL[m] || m), shares('Paid from', e => e.accountId, id => accById(id).name)] : [];

  return { ...l, title: `Monthly report, ${reportMonth(ym)}`, heading: 'Monthly report', sections: [...spending, accounts, ...rest, ...lists],
    summary: [{ label: 'Income', value: amt(f.income), color: 'good' }, { label: 'Spent', value: amt(f.spent) },
      { label: 'Saved', value: amt(f.saved), color: 'brand' }, l.summary[3]],
    footer: [l.footer[0], `Exported on ${fullDate(today())}.`] };
}

/** Each category next to the month before, or nothing when that month is not complete enough to compare. */
function reportComparison(r, amt) {
  const c = compareSpending('month', r.start);
  if (!c.fair) return [];
  const spent = new Map();
  const add = (range, k) => {
    for (const { id, cat, amount } of byCategory(db.entries.filter(e => inRange(e, range)))) {
      const x = spent.get(id) || { name: cat.name, now: 0, before: 0 };
      x[k] = amount;
      spent.set(id, x);
    }
  };
  add(c.upTo, 'now'); add(c.prevUpTo, 'before');
  const change = d => ({ text: (Math.round(d) > 0 ? '+' : '') + amt(d), color: Math.round(d) > 0 ? 'bad' : Math.round(d) < 0 ? 'good' : 'muted' });
  const days = x => `1 to ${shortDate(isoDate(addDays(x.end, -1)))}`;
  const right = label => ({ label, w: .2, right: true });
  return [{ title: `Compared with ${c.prevName}`, note: c.current ? `${days(c.upTo)} against ${days(c.prevUpTo)}` : '',
    cols: [{ label: 'Category', w: .4 }, right(c.prevName), right(c.name), right('Change')],
    rows: [...[...spent.values()].sort((a, b) => b.now - a.now || b.before - a.before).map(x => ({ cells: [x.name, amt(x.before), amt(x.now), change(x.now - x.before)] })),
      { total: true, cells: ['Total', amt(c.prevSpent), amt(c.spent), change(c.diff)] }] }];
}

/* ---------------- On the Reports screen ---------------- */

/** Shown for a month that has entries. */
function reportPdfButton(r) {
  if (!db.entries.some(e => inRange(e, r))) return '';
  const ym = isoDate(r.start).slice(0, 7);
  return `<button class="btn secondary report-pdf" data-reportpdf="${ym}">Export ${reportMonth(ym)} as PDF</button>`;
}

const reportFile = (pdf, ym) => new File([pdf], reportName(ym), { type: PDF_FILE.mime });
function canShareReport() {
  if (NATIVE) return !!(nativePlugin('Share') && nativePlugin('Filesystem'));
  try { return !!(navigator.canShare && navigator.canShare({ files: [reportFile('%PDF', '2026-01')] })); } catch (e) { return false; }
}
const reportFailed = (what, e) => alert(`Could not ${what} the report: ${e && e.message ? e.message : e}`);

/** Resolves to true once the file is saved, false if it was cancelled or failed. */
async function saveReport(pdf, ym) {
  try {
    const saved = await (NATIVE ? saveBackupNative : saveBackupWeb)(pdf, reportName(ym), PDF_FILE);
    if (saved) toast(`Report ${saved.where.startsWith('saved') ? saved.where : 'saved, ' + saved.where}`);
    return !!saved;
  } catch (e) { reportFailed('save', e); return false; }
}

async function shareReport(pdf, ym) {
  const title = `Monthly report, ${reportMonth(ym)}`;
  try {
    if (NATIVE) {
      const { uri } = await nativePlugin('Filesystem').writeFile({ path: reportName(ym), data: pdf, directory: 'CACHE', encoding: 'utf8' });
      await nativePlugin('Share').share({ title, files: [uri], dialogTitle: 'Share report' });
    } else await navigator.share({ files: [reportFile(pdf, ym)], title });
    return true;
  } catch (e) {
    if (e?.name !== 'AbortError' && !/cancel/i.test(String(e?.message))) reportFailed('share', e);
    return false;
  }
}

/** The Export button. Where files can be shared, asks whether to save or share; otherwise saves right away. */
function exportReport(ym) {
  let pdf;
  try { pdf = statementPdf(reportLayout(ym)); } catch (e) { reportFailed('make', e); return; }
  if (!canShareReport()) { saveReport(pdf, ym); return; }
  openSheet(`<h3>${reportMonth(ym)} report</h3>
    <p class="small muted">A PDF with your spending, savings, account balances and every entry of the month. Anyone who has the file can read it.</p>
    <button class="btn" data-savepdf>Save PDF</button>
    <button class="btn secondary" data-sharepdf style="margin-top:8px">Share PDF</button>
    <button class="btn secondary" data-close style="margin-top:8px">Cancel</button>`, s => {
    s.onclick = async ev => {
      const on = x => ev.target.closest(`[data-${x}]`);
      if (on('close') || (on('savepdf') && await saveReport(pdf, ym)) || (on('sharepdf') && await shareReport(pdf, ym))) closeSheet();
    };
  });
}
