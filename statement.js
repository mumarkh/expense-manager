'use strict';
/* Monthly account statement: its figures, its layout, and the email version of that layout.
   statement-pdf.js draws the same layout as a PDF and statement-mail.js sends both.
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

const statementTitle = ym => { const [y, m] = ym.split('-').map(Number); return `Account statement, ${MONTHS_FULL[m - 1]} ${y}`; };

const STATEMENT_COLORS = { ink: '#17201d', muted: '#5c6863', line: '#dfe5e2', brand: '#1f6f5c', soft: '#eef5f2', good: '#1d7a47', bad: '#b93232', onDark: '#d9ebe5' };

/**
 * What the statement says and in what order, as plain text, for both the email and the PDF.
 * A section is a table: `cols` (label, right-aligned or not, share of the PDF's width) and `rows` of cells.
 * A section can have `blocks` (label, value, sub) instead of a table, shown four to a row in alternating dark and light.
 * A cell is text, or { text, sub, color, indent, bold } where `sub` is a small second line.
 */
function statementLayout(s, { email = '', soFar = false } = {}) {
  const amt = n => numFmt.format(Math.abs(Math.round(n)));
  const signed = n => (Math.round(n) < 0 ? '-' : '') + amt(n);
  const day = d => `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  const from = s.all.openedMidMonth ? parseDate(s.all.startDate) : s.r.start;
  const last = soFar && s.all.current ? parseDate(today()) : addDays(s.r.end, -1);
  const muted = text => ({ text, color: 'muted' });
  const total = (...cells) => ({ total: true, cells });
  const row = (...cells) => ({ cells });
  const bold = (...cells) => ({ bold: true, cells });
  const left = (label, w) => ({ label, w }), right = (label, w) => ({ label, w, right: true });
  const accName = a => a.name + (a.number ? ` **${a.number}` : '');

  const own = amt(s.ownTransfers);
  const sections = [{ title: 'Your accounts',
    cols: [left('Account', .36), right('Opening', .16), right('In', .16), right('Out', .16), right('Closing', .16)],
    rows: [...s.accounts.map(a => row(accName(a.account), signed(a.opening), amt(a.moneyIn), amt(a.moneyOut), { text: signed(a.closing), bold: true })),
      ...(s.ownTransfers ? [row(muted('Less: moved between own accounts'), '', muted('-' + own), muted('-' + own), '')] : []),
      total('Total', signed(s.all.opening), amt(s.all.moneyIn), amt(s.all.moneyOut), signed(s.all.closing))] }];

  const f = s.flows;
  if (f.spent) sections.push({ title: 'Where your money went', note: `Total spent ${amt(f.spent)}`,
    blocks: s.categories.map(c => ({ label: c.cat.name, value: amt(c.amount), sub: c.amount / f.spent < .005 ? 'under 1%' : `${Math.round(c.amount / f.spent * 100)}%` })) });

  const part = (label, n) => (n ? [row({ text: label, indent: true }, signed(n))] : []);
  sections.push({ title: 'Saved and spent', cols: [left('', .75), right('', .25)], rows: [row('Income', signed(f.income)), row('Less: spending', signed(-f.spent)),
    ...(f.writeoff ? [row('Less: loans written off', signed(-f.writeoff))] : []), total('Saved this month', signed(f.saved)),
    ...part('Moved to investments', f.invested), ...part('Paid into committees (less payouts)', f.committees), ...part('Lent to people (less returned)', f.lending),
    row({ text: 'Kept in accounts', indent: true }, signed(f.kept))] });

  if (s.investments.length) sections.push({ title: 'Investments', note: 'At month end', cols: [left('Investment', .4), right('Put in', .18), right('Value', .18), right('Return', .24)],
    rows: s.investments.map(i => row(i.name, amt(i.put), amt(i.value), { text: i.ret === null ? 'No value yet' : `${pct(i.ret)} ${STATUS_LABEL[i.status]}`,
      color: { growing: 'good', losing: 'bad' }[i.status] || 'muted' })) });

  const describe = e => {
    const name = e.type === 'transfer' && e.method !== 'atm' ? `${accById(e.accountId).name} to ${accById(e.toAccountId).name}` : entryTitle(e).name;
    const note = (e.note || '').trim();
    const sub = [note ? name : '', e.type === 'expense' && e.method && e.method !== 'cash' ? METHOD_LABEL[e.method] : ''].filter(Boolean).join(', ');
    return { text: note || name, sub };
  };
  for (const a of s.accounts) sections.push({ title: accName(a.account), note: a.rows.length ? `${a.rows.length} ${a.rows.length === 1 ? 'entry' : 'entries'}` : 'No entries this month',
    cols: [left('Date', .12), left('Description', .52), right('Money out', .18), right('Money in', .18)],
    rows: [bold(shortDate(isoDate(from)), 'Opening balance', '', signed(a.opening)),
      ...a.rows.map(({ e, change }) => row(shortDate(e.date), describe(e), change < 0 ? amt(change) : '', change > 0 ? { text: amt(change), color: 'good' } : '')),
      bold('', 'Total for the month', amt(a.moneyOut), amt(a.moneyIn)), total(shortDate(isoDate(last)), 'Closing balance', '', signed(a.closing))] });

  const now = new Date();
  return { title: statementTitle(s.ym), period: `${from.getDate()} to ${day(last)}`, email, sections,
    summary: [{ label: 'Opening balance', value: signed(s.all.opening) }, { label: 'Money in', value: amt(s.all.moneyIn), color: 'good' },
      { label: 'Money out', value: amt(s.all.moneyOut) }, { label: 'Closing balance', value: signed(s.all.closing), color: 'brand' }],
    footer: ['Made by your Expense Manager app from the entries you recorded. This is a personal record, not a bank document.',
      `Last updated from the app on ${day(now)} at ${pad(now.getHours())}:${pad(now.getMinutes())}.`] };
}

/** Blocks in rows of four, dark and light in turn so that no two neighbours match. The last row is filled up with gaps. */
function blockRows(blocks) {
  const rows = [];
  for (let i = 0; i < blocks.length; i += 4) rows.push([0, 1, 2, 3].map(k => blocks[i + k] ? { ...blocks[i + k], dark: (i / 4 + k) % 2 === 0 } : null));
  return rows;
}

/** The email version, a complete HTML document. Email apps ignore style sheets, flexbox and grid, so it uses tables with inline styles. */
function statementHtml(l) {
  const C = STATEMENT_COLORS;
  const table = (rows, css = '') => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;${css}">${rows}</table>`;
  const cell = (v, col, r) => {
    const c = typeof v === 'string' ? { text: v } : v;
    const css = `padding:7px 8px${c.indent ? ' 7px 24px' : ''};border-bottom:1px solid ${C.line}` + (col.right ? ';text-align:right;white-space:nowrap' : '')
      + (r.total || r.bold || c.bold ? ';font-weight:bold' : '') + (r.total ? `;background:${C.soft}` : '') + (c.color ? `;color:${C[c.color]}` : '');
    return `<td style="${css}">${col.label === 'Date' ? esc(c.text).replace(' ', '&nbsp;') : esc(c.text)}${c.sub ? `<div style="font-size:12px;color:${C.muted}">${esc(c.sub)}</div>` : ''}</td>`;
  };
  const th = c => `<th style="padding:7px 8px;text-align:${c.right ? 'right' : 'left'};font-size:12px;color:${C.muted};border-bottom:2px solid ${C.brand}">${esc(c.label)}</th>`;
  const block = b => (b ? `<td width="25%" style="padding:7px 6px;vertical-align:top;background:${b.dark ? C.brand : C.soft};color:${b.dark ? '#ffffff' : C.ink};border:2px solid #ffffff"><div style="font-size:12px;color:${b.dark ? C.onDark : C.muted}">${esc(b.label)}</div>
    <div style="font-size:15px;font-weight:bold;margin-top:2px;white-space:nowrap">${b.value}</div><div style="font-size:12px;color:${b.dark ? C.onDark : C.muted};margin-top:1px">${b.sub}</div></td>` : '<td width="25%"></td>');
  const blocks = list => table(blockRows(list).map(r => `<tr>${r.map(block).join('')}</tr>`).join(''), `table-layout:fixed;color:${C.ink}`);
  const section = x => table(`<tr><td style="font-size:16px;font-weight:bold;color:${C.brand};padding:0 8px 6px">${esc(x.title)}</td>
    <td style="font-size:12px;color:${C.muted};text-align:right;padding:0 8px 6px">${esc(x.note)}</td></tr>`, 'margin-top:28px')
    + (x.blocks ? blocks(x.blocks) : table((x.cols.some(c => c.label) ? `<tr>${x.cols.map(th).join('')}</tr>` : '')
      + x.rows.map(r => `<tr valign="top">${r.cells.map((v, i) => cell(v, x.cols[i], r)).join('')}</tr>`).join('\n'), `font-size:13px;color:${C.ink}`));
  const box = b => `<td width="25%" style="padding:12px 8px;vertical-align:top"><div style="font-size:12px;color:${C.muted}">${b.label}</div>
    <div style="font-size:16px;font-weight:bold;color:${C[b.color || 'ink']};margin-top:3px;white-space:nowrap">${b.value}</div></td>`;

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(l.title)}</title></head>
<body style="margin:0;padding:0;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;font-family:Arial,Helvetica,sans-serif;color:${C.ink};text-align:left"><tr><td>
${table(`<tr><td style="padding:0 8px 12px;vertical-align:bottom"><div style="font-size:13px;color:${C.muted}">Expense Manager</div>
  <div style="font-size:22px;font-weight:bold;color:${C.brand};margin-top:2px">Account statement</div></td>
  <td style="padding:0 8px 12px;vertical-align:bottom;text-align:right;font-size:12px;line-height:1.5;color:${C.muted}">
  <b style="color:${C.ink};white-space:nowrap">${l.period}</b><br>${l.email ? `Sent to ${esc(l.email)}<br>` : ''}All amounts in PKR</td></tr>`, `border-bottom:3px solid ${C.brand};margin-bottom:16px`)}
${table(`<tr>${l.summary.map(box).join('')}</tr>`, `background:${C.soft}`)}
${l.sections.map(section).join('\n')}
<div style="font-size:12px;line-height:1.5;color:${C.muted};padding:20px 8px">${l.footer.map(esc).join('<br>')}</div>
</td></tr></table></td></tr></table></body></html>`;
}
