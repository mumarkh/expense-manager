'use strict';
/* ---------------- Search ----------------
   Takes the place of the month on the History tab: finds entries in every month by their words,
   amount and the filters below. ui.search holds what was asked, so going back from an entry shows the same results.
   Loaded before app.js, so nothing here may use app.js until something is called. */

const SEARCH_PAGE = 200; // rows shown at first, so a wide search stays quick
const NO_FILTERS = { dates: 'all', from: '', to: '', type: 'all', cat: '', acc: '', min: '', max: '' };
const DATE_CHOICES = [['all', 'All dates'], ['month', 'This month'], ['last', 'Last month'], ['year', 'This year'], ['own', 'Choose…']];
const TYPE_CHOICES = [['all', 'All'], ['in', 'Money in'], ['out', 'Money out'], ['transfer', 'Transfers']];

const searchRow = () => '<button type="button" class="search-open" data-search><i class="ic ic-search"></i>Search all entries</button>';

function openSearch() {
  if (ui.search) return;
  ui.search = { q: '', ...NO_FILTERS, shown: SEARCH_PAGE };
  if (!(history.state && history.state.page)) history.pushState({ page: true }, '');
  render(); window.scrollTo(0, 0);
  $('#search-q').focus();
}

/** Everything about an entry that can be searched for, in small letters. */
function searchText(e) {
  const t = entryTitle(e), a = actionById(e.action);
  return [t.name, e.note, a && a.label, e.accountId && accById(e.accountId).name, e.toAccountId && accById(e.toAccountId).name,
    e.type === 'expense' && METHOD_LABEL[e.method], e.amount, numFmt.format(e.amount), prettyDate(e.date)].filter(Boolean).join(' ').toLowerCase();
}

/** First and last day (inclusive) of the chosen dates; '' leaves that side open. */
function searchDates(q) {
  const now = new Date(), span = r => [isoDate(r.start), isoDate(addDays(r.end, -1))];
  if (q.dates === 'month') return span(periodRange('month', now));
  if (q.dates === 'last') return span(periodRange('month', shiftAnchor('month', now, -1)));
  if (q.dates === 'year') return span(periodRange('year', now));
  return q.dates === 'own' ? [q.from, q.to] : ['', ''];
}

function findEntries(q) {
  const words = q.q.toLowerCase().split(/\s+/).filter(Boolean);
  const [from, to] = searchDates(q), min = parseAmount(q.min), max = parseAmount(q.max);
  return sortNewest(db.entries.filter(e => {
    if ((from && e.date < from) || (to && e.date > to)) return false;
    if ((min && e.amount < min) || (max && e.amount > max)) return false;
    if (q.type === 'transfer' ? e.type !== 'transfer' : q.type === 'in' ? netChange(e) <= 0 : q.type === 'out' && netChange(e) >= 0) return false;
    if (q.cat && (e.type !== 'expense' || e.categoryId !== q.cat)) return false;
    if (q.acc && e.accountId !== q.acc && e.toAccountId !== q.acc) return false;
    if (!words.length) return true;
    const text = searchText(e);
    return words.every(w => text.includes(w));
  }));
}

/** The filters in use, as [names of the fields they set, label]. */
function activeFilters(q) {
  const [from, to] = searchDates(q), min = parseAmount(q.min), max = parseAmount(q.max), out = [];
  if (from || to) out.push(['dates', q.dates === 'own' ? (from && to ? `${shortDate(from)} – ${fullDate(to)}` : from ? `From ${fullDate(from)}` : `Until ${fullDate(to)}`) : DATE_CHOICES.find(([id]) => id === q.dates)[1]]);
  if (q.type !== 'all') out.push(['type', TYPE_CHOICES.find(([id]) => id === q.type)[1]]);
  if (q.cat) { const c = catById(q.cat); out.push(['cat', `${c.emoji} ${c.name}`]); }
  if (q.acc) { const a = accById(q.acc); out.push(['acc', `${a.emoji} ${a.name}`]); }
  if (min || max) out.push(['amount', min && max ? `${money(min)} – ${money(max)}` : min ? `From ${money(min)}` : `Up to ${money(max)}`]);
  return out;
}
function clearFilter(name) {
  Object.assign(ui.search, name === 'dates' ? { dates: 'all', from: '', to: '' } : name === 'amount' ? { min: '', max: '' } : { [name]: NO_FILTERS[name] });
  ui.search.shown = SEARCH_PAGE; render();
}

/** What a group of entries adds up to: spending if there is any, otherwise money in, otherwise money out. */
function groupTotal(items) {
  const spent = byType(items, 'expense'), moneyIn = sum(items, e => Math.max(0, netChange(e))), out = sum(items, e => Math.max(0, -netChange(e)));
  return spent ? ['Spent', spent] : moneyIn ? ['Money in', moneyIn] : out ? ['Money out', out] : ['Moved', sum(items)];
}

function searchResults() {
  const q = ui.search, asked = q.q.trim() || activeFilters(q).length;
  if (!asked) return '<div class="empty">Type a shop, note, person, category or amount. All months are searched.</div>';
  const found = findEntries(q);
  if (!found.length) return `<div class="empty">No entries match.${activeFilters(q).length ? ' Try removing a filter.' : ''}</div>`;
  const months = new Map(), [label, total] = groupTotal(found);
  for (const e of found) { const ym = e.date.slice(0, 7); if (!months.has(ym)) months.set(ym, []); months.get(ym).push(e); }
  let room = q.shown;
  const groups = [...months].map(([ym, items]) => {
    const rows = items.slice(0, Math.max(0, room)); room -= rows.length;
    if (!rows.length) return '';
    const [word, amount] = groupTotal(items);
    return `<div class="day-line"><span>${esc(monthLabel(ym))}</span>${items.length > 1 ? `<span class="day-total">${word} ${money(amount)}</span>` : ''}</div>
        <ul class="list">${rows.map(e => entryRow(e, null, true)).join('')}</ul>`;
  }).join('');
  return `<div class="card"><div class="figures"><div><div class="label">Found</div><b>${entriesText(found.length)}</b></div><div><div class="label">${label === 'Spent' ? 'Total spent' : label}</div><b>${money(total)}</b></div></div></div>
      <div class="card days">${groups}</div>
      ${found.length > q.shown ? `<button class="btn secondary" data-searchmore>Show more</button>` : ''}`;
}

function searchView() {
  const q = ui.search;
  return `<input id="search-q" type="search" class="search-box" maxlength="80" placeholder="Search all entries" aria-label="Search all entries" autocomplete="off" enterkeyhint="search" value="${esc(q.q)}">
      <div class="chips search-chips">${activeFilters(q).map(([name, label]) => `<button type="button" class="chip active" data-unfilter="${name}" aria-label="Remove filter: ${esc(label)}">${esc(label)} ✕</button>`).join('')}
        <button type="button" class="chip" data-searchfilter>+ Filter</button></div>
      <div id="search-results">${searchResults()}</div>`;
}

/** Typing redraws only the results, so the keyboard and cursor stay. */
function searchTyped(value) {
  ui.search.q = value; ui.search.shown = SEARCH_PAGE;
  $('#search-results').innerHTML = searchResults();
  tapRowsAsButtons($('#search-results'));
}

function filterSheet() {
  const st = { ...ui.search };
  const row = (key, choices) => `<div class="chips">${choices.map(([id, name]) => `<button type="button" class="chip ${st[key] === id ? 'active' : ''}" data-key="${key}" data-v="${esc(id)}" aria-pressed="${st[key] === id}">${esc(name)}</button>`).join('')}</div>`;
  const read = s => { for (const k of ['from', 'to', 'min', 'max']) { const i = s.querySelector('#q-' + k); if (i) st[k] = i.value; } };
  const count = s => { s.querySelector('[type=submit]').textContent = `Show ${entriesText(findEntries(st).length)}`; };
  const draw = s => {
    const top = s.scrollTop;
    s.innerHTML = `<form autocomplete="off" novalidate>${sheetHead('Filter')}
      <div class="field"><label>Dates</label>${row('dates', DATE_CHOICES)}</div>
      ${st.dates === 'own' ? `<div class="row"><div class="field grow"><label for="q-from">From</label><input type="date" id="q-from" value="${esc(st.from)}"></div><div class="field grow"><label for="q-to">To</label><input type="date" id="q-to" value="${esc(st.to)}"></div></div>` : ''}
      <div class="field"><label>Type</label>${row('type', TYPE_CHOICES)}</div>
      <div class="field"><label>Category</label>${row('cat', [['', 'All'], ...db.categories.map(c => [c.id, `${c.emoji} ${c.name}`])])}</div>
      <div class="field"><label>Account</label>${row('acc', [['', 'All'], ...db.accounts.map(a => [a.id, `${a.emoji} ${a.name}`])])}</div>
      <div class="row"><div class="field grow"><label for="q-min">Amount from</label><input id="q-min" data-money inputmode="decimal" placeholder="Rs 0" value="${esc(st.min)}"></div>
        <div class="field grow"><label for="q-max">to</label><input id="q-max" data-money inputmode="decimal" placeholder="Any" value="${esc(st.max)}"></div></div>
      <div class="sheet-foot row"><button type="button" class="btn secondary" data-clear>Clear all</button><button class="btn" type="submit"></button></div></form>`;
    s.scrollTop = top; count(s);
  };
  openSheet('', s => {
    draw(s);
    s.oninput = () => { read(s); count(s); };
    s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      if (b.dataset.key) { read(s); st[b.dataset.key] = b.dataset.v; draw(s); }
      else if ('clear' in b.dataset) { Object.assign(st, NO_FILTERS); draw(s); }
      else if ('close' in b.dataset) closeSheet();
    };
    s.onsubmit = ev => {
      ev.preventDefault(); read(s);
      const amounts = [st.min, st.max].map(v => (String(v).trim() ? parseAmount(v) : 0));
      if (amounts.includes(null)) { toast('Check the amounts'); return; }
      ui.search = { ...st, shown: SEARCH_PAGE };
      closeSheet(); render(); window.scrollTo(0, 0);
    };
  });
}
