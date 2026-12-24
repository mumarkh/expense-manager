'use strict';
/* ---------------- App lock (Android) ----------------
   Asks for the phone's own fingerprint, face or PIN before showing anything (AppLockPlugin.java).
   The settings belong to this phone, so they are stored apart from the data and are not in backups.
   Loaded before app.js, so that a locked app is covered before the first screen is drawn. */

const LOCK_KEY = 'expense-manager-lock';
const LOCK_AFTER = [[0, 'At once'], [1, '1 minute'], [5, '5 minutes']];

const Lock = {
  plugin: (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && window.Capacitor.Plugins && window.Capacitor.Plugins.AppLock) || null,
  on: false, after: 1, hide: false, // after: minutes away from the app before it locks again
  locked: false, asking: false, leftAt: 0,

  load() {
    try {
      const c = JSON.parse(localStorage.getItem(LOCK_KEY)) || {};
      this.on = c.on === true; this.hide = c.hide === true;
      if (LOCK_AFTER.some(([n]) => n === c.after)) this.after = c.after;
    } catch (e) { /* as if never set */ }
  },
  save() {
    try { localStorage.setItem(LOCK_KEY, JSON.stringify({ on: this.on, after: this.after, hide: this.hide })); return true; }
    catch (e) { return false; }
  },

  /** Covers the app. Everything behind the cover is hidden, so it cannot be read, tapped or reached by a screen reader. */
  cover() {
    if (this.locked) return;
    this.locked = true;
    const el = document.createElement('section');
    el.id = 'lock'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'App lock');
    el.innerHTML = `<div class="lock-logo"></div><h2>Expense Manager is locked</h2><p>Use your fingerprint, face or phone PIN to open it</p><button type="button" class="btn">Unlock</button>`;
    el.querySelector('button').onclick = () => this.open();
    document.body.appendChild(el);
    document.body.classList.add('locked');
  },
  uncover() {
    this.locked = false;
    document.body.classList.remove('locked');
    document.getElementById('lock')?.remove();
  },
  /** Shows Android's own check. Resolves to whether it passed. */
  async ask(title) {
    if (this.asking) return false;
    this.asking = true;
    try { return (await this.plugin.unlock({ title })).ok === true; }
    catch (e) { return false; }
    finally { this.asking = false; this.leftAt = 0; } // Android's screen also counts as leaving the app
  },
  async open() {
    let available = true;
    try { available = (await this.plugin.status()).available !== false; } catch (e) { /* ask, then */ }
    if (!available) { // removing the phone's screen lock needs its PIN, so this is its owner
      this.on = false; this.save(); this.uncover(); render();
      toast('App lock is off: this phone has no screen lock');
      return;
    }
    if (await this.ask('Open Expense Manager')) this.uncover();
  },

  start() {
    if (!this.plugin) return;
    this.load();
    if (this.hide) this.plugin.hide({ on: true }).catch(() => {});
    if (this.on) this.cover();
    document.addEventListener('DOMContentLoaded', () => { if (this.locked) this.open(); });
    document.addEventListener('visibilitychange', () => {
      if (!this.on || this.asking) return;
      if (document.hidden) { this.leftAt = Date.now(); if (!this.after) this.cover(); return; }
      const away = Date.now() - this.leftAt;
      if (this.leftAt && (away < 0 || away >= this.after * 60000)) this.cover(); // away < 0: the clock was set back
      this.leftAt = 0;
      if (this.locked) this.open();
    });
  },
};
Lock.start();

function lockPage() {
  const toggle = (name, on, title, sub) => `<div class="row lock-row"><div class="grow"><div class="set-name" id="l-${name}">${title}</div><div class="small muted">${sub}</div></div>
        <button type="button" class="switch" role="switch" aria-checked="${on}" aria-labelledby="l-${name}" data-lock="${name}"></button></div>`;
  return `<div class="card">
        ${toggle('on', Lock.on, 'Ask before opening', "Fingerprint, face, or this phone's PIN")}
        ${Lock.on ? `<div class="field"><label>Lock again after leaving the app for</label><div class="chips">${LOCK_AFTER.map(([n, name]) => `<button type="button" class="chip ${n === Lock.after ? 'active' : ''}" aria-pressed="${n === Lock.after}" data-lock="${n}">${name}</button>`).join('')}</div></div>` : ''}
        ${toggle('hide', Lock.hide, 'Hide in recent apps', 'Also blocks screenshots of the app')}
        <p class="small muted" style="margin-bottom:0">There is no separate password to forget. If you change the phone's PIN, the new one works here too. Backup files are not locked.</p>
      </div>`;
}

async function lockAction(what) {
  if (what === 'hide') {
    try { await Lock.plugin.hide({ on: !Lock.hide }); Lock.hide = !Lock.hide; } catch (e) { toast('This did not work on this phone'); }
  } else if (what === 'on') {
    let secure = false;
    try { secure = (await Lock.plugin.status()).available === true; } catch (e) { /* treated as none */ }
    if (!secure && !Lock.on) { alert("This phone has no screen lock yet. Set a PIN, pattern or fingerprint in the phone's Settings under Security first, then turn this on."); return; }
    // Checked both ways: turning it on shows that it works, and only the owner can turn it off.
    if (!await Lock.ask(Lock.on ? 'Turn off app lock' : 'Turn on app lock')) return;
    Lock.on = !Lock.on;
  } else Lock.after = Number(what);
  if (!Lock.save()) toast('Could not save: phone storage is full');
  render();
}
