'use strict';
/* Monthly account statement, laid out for email.
   Email apps ignore style sheets, flexbox and grid, so this uses tables with inline styles only.
   Loaded after app.js and uses its helpers and data. */

/** Everything the statement for month `ym` ("2026-11") shows. All figures are as at the end of that month. */
function monthStatement(ym) {
  const [y, m] = ym.split('-').map(Number);
  const r = { start: new Date(y, m - 1, 1), end: new Date(y, m, 1) };
  const to = isoDate(r.end);
  const all = statement(r, 'all');
  const oldestFirst = list => sortNewest(list).reverse();

  const accounts = db.accounts.map(a => {
    const s = statement(r, a.id);
    const rows = oldestFirst(s.items).map(e => ({ e, change: delta(e, a.id) })).filter(x => x.change);
    return { account: a, opening: s.opening, moneyIn: s.moneyIn, moneyOut: s.moneyOut, closing: s.closing, rows };
  }).filter(a => a.rows.length || Math.round(a.opening) || !a.account.closed);

  // Moving money between own accounts shows in both accounts but is neither money in nor out overall.
  const ownTransfers = byType(all.items, 'transfer');

  const investments = db.investments.map(i => {
    const mine = db.entries.filter(e => e.investmentId === i.id && e.date < to);
    const put = byType(mine, 'invest') - byType(mine, 'divest');
    const last = db.valuations.filter(v => v.investmentId === i.id && v.date < to)
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)).pop();
    const ret = last && put > 0 ? ((last.value - put) / put) * 100 : null;
    const status = ret === null ? 'new' : ret > 1 ? 'growing' : ret < -1 ? 'losing' : 'stagnant';
    return { name: i.name, put, value: last ? last.value : put, ret, status, used: mine.length > 0 };
  }).filter(i => i.used);

  return { ym, r, all, accounts, ownTransfers, flows: flows(all.items), categories: byCategory(all.items), investments };
}

/** The statement as a complete HTML document, ready to be an email body. `email` is shown as "Sent to". */
function statementHtml(s, { email = '' } = {}) {
  const INK = '#17201d', MUTED = '#5c6863', LINE = '#dfe5e2', BRAND = '#1f6f5c', SOFT = '#eef5f2', GOOD = '#1d7a47', BAD = '#b93232';
  const amt = n => numFmt.format(Math.abs(Math.round(n)));
  const signed = n => (Math.round(n) < 0 ? '-' : '') + amt(n);
  const day = d => `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  const from = s.all.openedMidMonth ? parseDate(s.all.startDate) : s.r.start;
  const last = addDays(s.r.end, -1);

  const td = (html, css = '') => `<td style="padding:7px 8px;border-bottom:1px solid ${LINE};vertical-align:top;${css}">${html}</td>`;
  const num = (html, css = '') => td(html, `text-align:right;white-space:nowrap;${css}`);
  const th = (label, right) => `<th style="padding:7px 8px;text-align:${right ? 'right' : 'left'};font-size:12px;font-weight:bold;color:${MUTED};border-bottom:2px solid ${BRAND}">${label}</th>`;
  const table = (head, rows) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;color:${INK}">${head ? `<tr>${head}</tr>` : ''}${rows}</table>`;
  const heading = (title, right = '') => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:28px"><tr>
    <td style="font-size:16px;font-weight:bold;color:${BRAND};padding:0 8px 6px">${title}</td>
    <td style="font-size:12px;color:${MUTED};text-align:right;padding:0 8px 6px">${right}</td></tr></table>`;
  const B = 'font-weight:bold;', TOTAL = `${B}background:${SOFT};`;

  const box = (label, value, color = INK) => `<td width="25%" style="padding:12px 8px;vertical-align:top">
    <div style="font-size:12px;color:${MUTED}">${label}</div><div style="font-size:16px;font-weight:bold;color:${color};margin-top:3px;white-space:nowrap">${value}</div></td>`;
  const summary = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SOFT};border-collapse:collapse"><tr>
    ${box('Opening balance', signed(s.all.opening))}${box('Money in', amt(s.all.moneyIn), GOOD)}${box('Money out', amt(s.all.moneyOut))}${box('Closing balance', signed(s.all.closing), BRAND)}</tr></table>`;

  const accName = a => esc(a.name) + (a.number ? ` <span style="color:${MUTED}">**${esc(a.number)}</span>` : '');
  const accountRows = s.accounts.map(a => `<tr>${td(accName(a.account))}${num(signed(a.opening))}${num(amt(a.moneyIn))}${num(amt(a.moneyOut))}${num(signed(a.closing), B)}</tr>`).join('')
    + (s.ownTransfers ? `<tr>${td('Less: moved between own accounts', `color:${MUTED}`)}${num('')}${num('-' + amt(s.ownTransfers), `color:${MUTED}`)}${num('-' + amt(s.ownTransfers), `color:${MUTED}`)}${num('')}</tr>` : '')
    + `<tr>${td('Total', TOTAL)}${num(signed(s.all.opening), TOTAL)}${num(amt(s.all.moneyIn), TOTAL)}${num(amt(s.all.moneyOut), TOTAL)}${num(signed(s.all.closing), TOTAL)}</tr>`;

  const f = s.flows;
  const spendRows = s.categories.map(c => `<tr>${td(esc(c.cat.name))}${num(amt(c.amount))}${num(Math.round(c.amount / f.spent * 100) + '%', `color:${MUTED}`)}</tr>`).join('')
    + `<tr>${td('Total spent', TOTAL)}${num(amt(f.spent), TOTAL)}${num('', TOTAL)}</tr>`;

  const line = (label, n, css = '') => `<tr>${td(label, css)}${num(signed(n), css)}</tr>`;
  const sub = 'padding-left:24px;';
  const savedRows = line('Income', f.income) + line('Less: spending', -f.spent) + (f.writeoff ? line('Less: loans written off', -f.writeoff) : '')
    + line('Saved this month', f.saved, TOTAL)
    + (f.invested ? line('Moved to investments', f.invested, sub) : '') + (f.committees ? line('Paid into committees (less payouts)', f.committees, sub) : '')
    + (f.lending ? line('Lent to people (less returned)', f.lending, sub) : '') + line('Kept in accounts', f.kept, sub);

  const invRows = s.investments.map(i => `<tr>${td(esc(i.name))}${num(amt(i.put))}${num(amt(i.value))}${num(
    i.ret === null ? 'No value yet' : `${pct(i.ret)} ${STATUS_LABEL[i.status]}`,
    `color:${i.status === 'growing' ? GOOD : i.status === 'losing' ? BAD : MUTED}`)}</tr>`).join('');

  const describe = e => {
    const name = entryTitle(e).name, note = (e.note || '').trim();
    const small = [note ? name : '', e.type === 'expense' && e.method && e.method !== 'cash' ? METHOD_LABEL[e.method] : ''].filter(Boolean).join(', ');
    return esc(note || name) + (small ? `<div style="font-size:12px;color:${MUTED}">${esc(small)}</div>` : '');
  };
  const details = s.accounts.map(a => heading(accName(a.account), a.rows.length ? `${a.rows.length} ${a.rows.length === 1 ? 'entry' : 'entries'}` : 'No entries this month')
    + table(th('Date') + th('Description') + th('Money out', true) + th('Money in', true),
      `<tr>${td(shortDate(isoDate(from)), B + 'white-space:nowrap')}${td('Opening balance', B)}${num('')}${num(signed(a.opening), B)}</tr>`
      + a.rows.map(({ e, change }) => `<tr>${td(shortDate(e.date), 'white-space:nowrap')}${td(describe(e))}${num(change < 0 ? amt(change) : '')}${num(change > 0 ? amt(change) : '', `color:${GOOD}`)}</tr>`).join('')
      + `<tr>${td('')}${td('Total for the month', B)}${num(amt(a.moneyOut), B)}${num(amt(a.moneyIn), B)}</tr>`
      + `<tr>${td(shortDate(isoDate(last)), TOTAL + 'white-space:nowrap')}${td('Closing balance', TOTAL)}${num('', TOTAL)}${num(signed(a.closing), TOTAL)}</tr>`)).join('');

  const title = `Account statement, ${MONTHS_FULL[s.r.start.getMonth()]} ${s.r.start.getFullYear()}`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>
<body style="margin:0;padding:0;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;font-family:Arial,Helvetica,sans-serif;color:${INK};text-align:left"><tr><td>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-bottom:3px solid ${BRAND};margin-bottom:16px"><tr>
    <td style="padding:0 8px 12px;vertical-align:bottom"><div style="font-size:13px;color:${MUTED}">Expense Manager</div>
      <div style="font-size:22px;font-weight:bold;color:${BRAND};margin-top:2px">Account statement</div></td>
    <td style="padding:0 8px 12px;vertical-align:bottom;text-align:right;font-size:12px;line-height:1.5;color:${MUTED}">
      <b style="color:${INK};white-space:nowrap">${from.getDate()} to ${day(last)}</b><br>${email ? `Sent to ${esc(email)}<br>` : ''}All amounts in PKR</td></tr></table>
  ${summary}
  ${heading('Your accounts')}${table(th('Account') + th('Opening', true) + th('In', true) + th('Out', true) + th('Closing', true), accountRows)}
  ${f.spent ? heading('Where your money went') + table(th('Category') + th('Spent', true) + th('Share', true), spendRows) : ''}
  ${heading('Saved and spent')}${table('', savedRows)}
  ${invRows ? heading('Investments', 'At month end') + table(th('Investment') + th('Put in', true) + th('Value', true) + th('Return', true), invRows) : ''}
  ${details}
  <div style="font-size:12px;line-height:1.5;color:${MUTED};padding:20px 8px">Made by your Expense Manager app from the entries you recorded. This is a personal record, not a bank document.</div>
</td></tr></table></td></tr></table></body></html>`;
}
