'use strict';
// The category sheet offers a list of icons; typing a name suggests one until the user picks by hand.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, baseData, teardown, STORE_KEY } = require('./helpers');

after(teardown);

test('new category: name suggests an icon, tapping one picks it, and it is saved', async () => {
  const { page, context, errors } = await openApp(baseData());
  try {
    await page.click('.tabs button[data-tab="settings"]');
    await page.click('[data-newcat]');
    assert.ok(await page.locator('#sheet .icon-opt').count() >= 40, 'icon list shown');
    await page.fill('#c-name', 'Kids school');
    assert.equal(await page.inputValue('#c-emoji'), '👶');
    await page.fill('#c-name', 'Food');
    assert.equal(await page.inputValue('#c-emoji'), '🍲');
    await page.fill('#c-name', 'Petrol');
    assert.equal(await page.inputValue('#c-emoji'), '⛽');
    await page.click('#sheet .icon-opt[title="Pets"]');
    assert.equal(await page.inputValue('#c-emoji'), '🐾');
    assert.equal(await page.locator('#sheet .icon-opt.active').getAttribute('title'), 'Pets');
    await page.fill('#c-name', 'Cat food'); // hand pick sticks
    assert.equal(await page.inputValue('#c-emoji'), '🐾');
    await page.click('#sheet button[type=submit]');
    const saved = await page.evaluate(k => JSON.parse(localStorage.getItem(k)).categories.find(c => c.name === 'Cat food'), STORE_KEY);
    assert.equal(saved.emoji, '🐾');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('editing a category keeps its icon and highlights it in the list', async () => {
  const { page, context, errors } = await openApp(baseData());
  try {
    await page.click('.tabs button[data-tab="settings"]');
    await page.click('[data-cat="groceries"]');
    assert.equal(await page.locator('#sheet .icon-opt.active').getAttribute('title'), 'Groceries');
    await page.fill('#c-name', 'Fuel and food');
    assert.equal(await page.inputValue('#c-emoji'), '🛒');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
