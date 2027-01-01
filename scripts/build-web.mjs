// Copies the PWA files into www/, which Capacitor bundles into the Android app.
// The web app itself has no build step; this only picks the files the app needs.
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const FILES = ['index.html', 'app.js', 'recurring.js', 'backup.js', 'before.js', 'zakat.js', 'cards.js', 'borrow.js', 'lock.js', 'drive-backup.js', 'search.js', 'returns.js', 'budgets.js', 'advisor.js', 'advisor-plan.js', 'advisor-savings.js', 'advisor-settings.js', 'statement.js', 'statement-pdf.js', 'report-pdf.js', 'statement-mail.js', 'google', 'styles.css', 'manifest.webmanifest', 'sw.js', 'icons'];
rmSync('www', { recursive: true, force: true });
mkdirSync('www');
for (const f of FILES) cpSync(f, `www/${f}`, { recursive: true });
console.log('Copied web app to www/');
