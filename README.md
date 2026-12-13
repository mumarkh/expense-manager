# Expense Manager

A small personal app to track expenses, savings and investments in PKR. It is an installable, offline-capable web app (PWA): open the link on your phone and choose **Add to Home screen** / **Install app**.

**Your data stays on your device.** Nothing is sent to any server. Use *Settings → Save backup* to keep a backup file (e.g. in Google Drive).

## Features
- Separate accounts (Bank, Cash, add more) with starting balances; ATM withdrawals as Bank → Cash transfers
- Expenses by category, income, money moved to savings and used from savings
- Weekly / monthly / yearly reports, top spending areas, spent vs saved
- Investments with manually updated values, marked Growing / Stagnant / Losing
- JSON backup and restore

## Tech
Plain HTML, CSS and JavaScript, no build step. Data in `localStorage`. `sw.js` caches the app for offline use (bump `CACHE` on each release). Can be wrapped into an Android APK later with Capacitor.
