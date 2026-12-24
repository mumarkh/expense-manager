'use strict';
// App themes: picking colours and a pattern, keeping them, and staying readable in light and dark.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, importFile, teardown, STORE_KEY, openSettings } = require('./helpers');

after(teardown);
const savedTheme = page => page.evaluate(k => JSON.parse(localStorage.getItem(k)).settings.theme, STORE_KEY);
const banner = page => page.evaluate(() => getComputedStyle(document.querySelector('.topbar')).backgroundImage);
const withTheme = theme => { const d = baseData(); d.settings.theme = theme; return d; };
const openPicker = page => openSettings(page, 'theme');

test('picking colours and a pattern applies at once and survives a restart', async () => {
  const { page, context, errors } = await openApp(baseData());
  try {
    const before = await banner(page);
    await openPicker(page);
    await page.click('[data-pick="ocean"]');
    await page.click('[data-pattern="waves"]');
    assert.notEqual(await banner(page), before);
    assert.equal(await page.locator('.topbar').getAttribute('data-pat'), 'waves');
    await page.click('#back');
    assert.match(await page.textContent('#view [data-page="theme"]'), /Ocean · Waves/);
    const chosen = await banner(page);
    await page.reload();
    assert.equal(await banner(page), chosen);
    assert.equal(await page.locator('body').getAttribute('data-pat'), 'waves');
    await openPicker(page);
    await page.click('[data-pick="classic"]');
    await page.click('[data-pattern="none"]');
    assert.equal(await banner(page), before);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('"My own" takes two colours and remembers them while another theme is used', async () => {
  const { page, context, errors } = await openApp(baseData());
  try {
    await openPicker(page);
    await page.click('[data-pick="custom"]');
    await page.click('[data-from="#be123c"]');
    await page.click('[data-to="#4338ca"]');
    assert.equal(await banner(page), 'linear-gradient(135deg, rgb(190, 18, 60), rgb(67, 56, 202))');
    await page.click('[data-pick="forest"]');
    await page.click('[data-pick="custom"]');
    assert.deepEqual(await savedTheme(page), { id: 'custom', pattern: 'none', from: '#be123c', to: '#4338ca' });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('with a theme chosen, only its row in Settings opens the theme picker', async () => {
  const { page, context, errors } = await openApp(withTheme({ id: 'ocean', pattern: 'waves' }));
  try {
    await page.evaluate(() => { window.__opened = 0; const open = openSettingsPage; VIEW_ACTIONS.page = v => { window.__opened++; open(v); }; });
    for (const tab of ['home', 'history', 'reports', 'invest', 'settings']) {
      await page.click(`.tabs button[data-tab="${tab}"]`);
      // Tap everything that has no action of its own: headings, plain text, card edges, the page itself.
      const opened = await page.evaluate(() => {
        const names = Object.keys(VIEW_ACTIONS).concat('banks').map(k => `[data-${k}]`).join(',');
        const view = document.querySelector('#view');
        for (const el of [view, ...view.querySelectorAll('*')]) {
          const own = el.closest(names);
          if ((own && view.contains(own)) || el.matches('input')) continue;
          el.click();
          if (!document.querySelector('#sheet').hidden || window.__opened) return el.outerHTML.slice(0, 80);
        }
        return null;
      });
      assert.equal(opened, null, `${tab}: a plain tap opened something`);
    }
    await page.click('#view [data-page="theme"]');
    assert.equal(await page.textContent('#title'), 'App theme');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('a backup without a theme keeps the current one; unknown theme values are dropped', async () => {
  const { page, context, errors } = await openApp(withTheme({ id: 'violet', pattern: 'dots' }));
  try {
    await importFile(page, baseData());
    assert.deepEqual(await savedTheme(page), { id: 'violet', pattern: 'dots' });
    await importFile(page, withTheme({ id: 'custom', pattern: '"><img src=x>', from: 'red;}', to: '#000000' }));
    assert.deepEqual(await savedTheme(page), { id: 'classic', pattern: 'none' });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('text stays readable in every theme and in every pair of own colours', async () => {
  const { page, context } = await openApp(baseData());
  try {
    const low = await page.evaluate(() => {
      const bad = [];
      const pairs = [...THEMES.filter(t => t.id !== 'classic').map(t => [t.from, t.to]), ...THEME_COLORS.flatMap(([a]) => THEME_COLORS.map(([b]) => [a, b]))];
      const text = { light: ['#17201d', '#525b58'], dark: ['#e8eeeb', '#a4b0ab'] }; // --text and the themed --muted in styles.css
      for (const [from, to] of pairs) {
        for (const c of [from, to]) if (contrast(c, '#ffffff') < 4.5) bad.push(`white on ${c}`);
        for (const [mode, s] of Object.entries(themeShades({ from, to }))) {
          for (const on of ['bg', 'card', 'soft']) if (contrast(s.brand, s[on]) < 4.5) bad.push(`${mode} accent on ${on}, ${from}`);
          for (const t of text[mode]) for (const on of ['bg', 'card', 'page-a', 'page-b']) if (contrast(t, s[on]) < 4.5) bad.push(`${mode} ${t} on ${on}, ${from} ${to}: ${contrast(t, s[on]).toFixed(2)}`);
        }
      }
      return [...new Set(bad)];
    });
    assert.deepEqual(low, []);
  } finally { await context.close(); }
});

test('green and amber text is readable on a card in light and dark', async () => {
  const lum = c => { const v = c.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const { page, context } = await openApp(baseData());
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    const [card, good, warn] = await page.evaluate(() => ['--card', '--good', '--warn'].map(n => { const d = document.createElement('i'); d.style.color = `var(${n})`; document.body.append(d); const c = getComputedStyle(d).color.match(/\d+/g).map(Number); d.remove(); return c; }));
    for (const c of [good, warn]) { const [a, b] = [lum(card), lum(c)].sort((x, y) => y - x); assert.ok((a + 0.05) / (b + 0.05) >= 5, `${colorScheme} ${c}`); }
  }
  await context.close();
});
