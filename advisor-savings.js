'use strict';
/* ---------------- Advisor: savings, investments, and money owed ----------------
   More checks for the advisor, see advisor.js for what a suggestion holds.
   Loaded before app.js, so nothing here may use app.js until something is called. */

const IDLE_MONTHS = 6;     // money in accounts beyond this many months of spending could do more
const LENT_QUIET_DAYS = 90;
const OWED_SOON_DAYS = 7;

/** Closes the sheet and shows a tab, after the sheet's own step back is done. */
function adviceToTab(open) {
  if (history.state && history.state.sheet) { window.addEventListener('popstate', open, { once: true }); closeSheet(); }
  else { closeSheet(); open(); }
}

/* ---------------- Savings ---------------- */

ADVICE_CHECKS.push(x => {
  const u = x.usual; if (!u) return [];
  const extra = x.money - cardsOwed() - IDLE_MONTHS * u.spent; if (extra < u.spent * 0.5) return [];
  return [{ key: 'idle', rank: 3, size: extra, emoji: '💤', name: 'Money not in use',
    title: amt => `${amt(extra)} could do more for you`, text: () => `Your accounts hold more than ${IDLE_MONTHS} months of spending.`,
    why: amt => [[`${IDLE_MONTHS} months of spending is ${money(IDLE_MONTHS * u.spent)}`, 'More than most people need at hand'], [`You have ${amt(x.money)}`, 'Prices rise, so money that stands still buys less each year']],
    can: amt => [['Keep it if you need it soon', 'For example for renovation, fees or a wedding'], [`Or put up to ${amt(extra)} to work`, 'Compare the risk, the return, and how fast you can take it out']],
    act: { label: 'See my investments', run: () => adviceToTab(() => showTab('invest')) } }];
});

ADVICE_CHECKS.push(x => {
  if (!(db.budgets.target > 0)) return [];
  const b = budgetStatus(x.now), m = x.month(x.now); if (b.noIncome || b.left > -1 || m.spent > b.income) return [];
  return [{ key: 'target', month: x.now, rank: 3, size: -b.left, emoji: '🎯', name: 'Savings target', planned: true,
    title: () => `${money(-b.left)} short of your savings target`, text: () => `Your target is ${money(b.target)} a month.`,
    why: () => [[`You spent ${money(m.spent)} of ${money(b.income)}`, `That leaves ${money(b.income - m.spent)}`], ...byCategory(m.entries).slice(0, 2).map(c => [`${esc(c.cat.name)}: ${money(c.amount)}`, 'One of your largest areas this month'])],
    can: () => [['Move your savings on salary day', 'Then you spend what is left, and do not save what is left'], ['Or choose a target you can keep', 'A smaller one that works every month is worth more']],
    act: { label: 'Open budgets', run: () => adviceToPage('budgets') } }];
});

/* ---------------- Investments ---------------- */

const investmentStates = () => db.investments.map(i => ({ i, s: investmentSummary(i) })).filter(v => v.s.invested > 0);
const openInvestment = id => fromAdvice(() => investmentDetail(id));

ADVICE_CHECKS.push(() => investmentStates().filter(v => ['stagnant', 'losing'].includes(v.s.status) && !valueIsOld(v.s)).map(({ i, s }) => {
  const rate = db.settings.compareRate ?? null, losing = s.status === 'losing', perYear = s.yearly === null ? null : pct(s.yearly);
  const lost = rate !== null && s.yearly !== null ? Math.max(0, (s.current * (rate - s.yearly)) / 100) : 0;
  return { key: `invest:${i.id}`, rank: 3, size: losing ? -s.gain : lost, emoji: losing ? '📉' : '📈', name: i.name,
    title: () => (losing ? `${esc(i.name)} is losing money` : rate === null ? `${esc(i.name)} is hardly growing` : `${esc(i.name)} earns less than your ${rate}%`),
    text: () => (perYear ? `${perYear} a year so far.` : `${pct(s.ret)} in total so far.`),
    why: amt => [[`You put in ${amt(s.invested)}`, `It was worth ${amt(s.current)} at the last update`],
      ...(lost >= 1 ? [[`About ${amt(lost)} less in a year`, `Than the ${rate}% a year you compare with`]] : [])],
    can: () => [['Find out why before adding more', 'Look at its fees, and at how similar ones did'], ['Think about how long you want to keep it', 'Some investments go up and down and need years']],
    act: { label: 'Open this investment', run: () => openInvestment(i.id) } };
}));

ADVICE_CHECKS.push(() => {
  const age = v => (v.s.latest ? valueAge(v.s) : Math.max(...v.s.entries.map(e => daysSince(e.date + 'T12:00:00'))));
  const old = investmentStates().filter(v => (v.s.latest ? valueIsOld(v.s) : age(v) > VALUE_OLD_DAYS)).sort((a, b) => age(b) - age(a)); if (!old.length) return [];
  const one = old.length === 1, first = old[0];
  return [{ key: 'values', rank: 4, size: sum(old, v => v.s.current), emoji: '🔄', name: 'Investment values',
    title: () => (one ? `Update the value of ${esc(first.i.name)}` : `Update the value of ${old.length} investments`), text: () => 'Then you see whether your money is growing.',
    why: () => old.slice(0, 4).map(v => [esc(v.i.name), v.s.latest ? `Last updated ${valueAge(v.s)} days ago` : 'No value added yet']),
    can: () => [['Look up what it is worth today', 'On its statement, app or website'], ['Do this once a month', 'The return is only as right as the last value']],
    act: { label: one ? 'Update it now' : `Start with ${esc(first.i.name)}`, run: () => openInvestment(first.i.id) } }];
});

/* ---------------- Owed ---------------- */

ADVICE_CHECKS.push(() => cards().map(a => ({ a, b: cardBill(a) })).filter(({ b }) => b.left > 0.5 && (b.left < b.amount - 0.5 || b.payBy < today())).map(({ a, b }) => {
  const late = b.payBy < today(), paid = b.amount - b.left;
  return { key: `card:${a.id}`, month: b.date.slice(0, 7), rank: 1, size: b.left, emoji: a.emoji, name: a.name,
    title: amt => (late ? `${esc(a.name)}: ${amt(b.left)} is late` : `Pay the other ${amt(b.left)} of ${esc(a.name)}`), text: () => (late ? `It was due on ${esc(shortDate(b.payBy))}.` : `Pay it by ${esc(shortDate(b.payBy))}.`),
    why: amt => [[`The bill was ${amt(b.amount)}`, paid > 0.5 ? `${amt(paid)} is paid` : 'Nothing is paid yet'], ['Banks usually charge for what stays unpaid', 'Often more than any saving earns']],
    can: () => [['Pay the full amount if you can', 'Before saving or investing more'], ['Wait with new purchases on this card', 'Until the bill is paid']],
    act: { label: 'Pay the bill', run: () => fromAdvice(() => payCardForm(a.id)) } };
}));

ADVICE_CHECKS.push(() => lenders().filter(({ s }) => s.owed > 0.5 && s.payBy && daysUntil(s.payBy) <= OWED_SOON_DAYS).map(({ p, s }) => {
  const n = daysUntil(s.payBy);
  return { key: `borrowed:${p.id}`, month: s.payBy.slice(0, 7), rank: 1, size: s.owed, emoji: '🙋', name: `Pay back ${p.name}`,
    title: amt => `Pay back ${amt(s.owed)} to ${esc(p.name)}`, text: () => (n < 0 ? `You promised it by ${esc(shortDate(s.payBy))}.` : n === 0 ? 'It is due today.' : `It is due on ${esc(shortDate(s.payBy))}.`),
    why: amt => [[`You borrowed ${amt(s.borrowed)}`, `${amt(s.paid + s.forgiven)} is settled`]],
    can: () => [['Set this money aside first', 'Before other spending'], ['Or agree on a new date', 'Tell them before the day comes']],
    act: { label: 'Pay back', run: () => fromAdvice(() => entryForm(null, { action: 'payback', personId: p.id, amount: String(s.owed) })) } };
}));

ADVICE_CHECKS.push(() => db.people.map(p => ({ p, s: personSummary(p) })).filter(({ s }) => s.outstanding > 0.5).flatMap(({ p, s }) => {
  const last = sortNewest(s.entries)[0], days = daysSince(last.date + 'T12:00:00'); if (days < LENT_QUIET_DAYS) return [];
  return [{ key: `lent:${p.id}`, rank: 4, size: s.outstanding, emoji: '🤝', name: p.name,
    title: () => `${esc(p.name)} has not paid back for ${Math.floor(days / 30)} months`, text: amt => `Still owed to you: ${amt(s.outstanding)}.`,
    why: amt => [[`You lent ${amt(s.lent)}`, `${amt(s.returned)} came back`], ['The last change was', esc(fullDate(last.date))]],
    can: () => [['Ask when they can pay', 'Small amounts each month also work'], ['Or write it off', 'If it will not come back, your savings then show the truth']],
    act: { label: `Open ${esc(p.name)}`, run: () => fromAdvice(() => personDetail(p.id)) } }];
}));

/* ---------------- Going well ---------------- */

ADVICE_GOOD.push(x => {
  const out = [], monthsSince = ym => (Number(x.now.slice(0, 4)) - Number(ym.slice(0, 4))) * 12 + Number(x.now.slice(5)) - Number(ym.slice(5));
  const running = db.committees.map(c => ({ c, s: committeeSummary(c) })).filter(v => v.c.startMonth && v.c.startMonth <= x.now && v.s.left > 0 && v.s.paidCount > 0);
  if (running.length && running.every(v => v.s.paidCount >= Math.min(v.c.months, monthsSince(v.c.startMonth) + 1))) out.push({ emoji: '🗓️', title: 'Every committee installment is paid',
    text: running.length === 1 ? `${esc(running[0].c.name)}, ${running[0].s.paidCount} of ${running[0].c.months}` : `${running.length} committees` });
  const best = investmentStates().filter(v => v.s.status === 'growing' && !valueIsOld(v.s) && v.s.yearly !== null).sort((a, b) => b.s.yearly - a.s.yearly)[0];
  if (best) out.push({ emoji: '📈', title: `${esc(best.i.name)} is growing`, text: `${pct(best.s.yearly)} a year so far` });
  return out;
});
ADVICE_SETUP.push(() => (db.investments.length || !db.entries.length ? [] : [{ emoji: '📈', title: 'Add what you have invested', text: 'Then you see whether it is growing', attr: 'data-newinv' }]));
