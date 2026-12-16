# Expense Manager

A small personal app to track expenses, savings and investments in PKR. It is an installable, offline-capable web app (PWA): open the link on your phone and choose **Add to Home screen** / **Install app**.

**Your data stays on your device.** Nothing is sent to any server. Use *Settings → Save backup* to keep a backup file (e.g. in Google Drive).

## Features
- Several bank accounts plus cash, each with its real starting balance
- Every entry starts with the account: money in (salary, transfer received, lent money returned, committee payout, other) or money out (ATM withdrawal to cash, POS or online purchase, transfer payment, lending, committee installment, investment, move to own account)
- Saved each month = income − spending, split into what stayed in accounts, committees, lending and investments
- Lending ledger per person with write-off; committees with installments, payout turn and what is still owed
- Weekly / monthly / yearly reports by category, payment method and account
- Investments with manually updated values, marked Growing / Stagnant / Losing
- JSON backup and restore

## Tech
Plain HTML, CSS and JavaScript, no build step. Data in `localStorage`. `sw.js` caches the app for offline use (bump `CACHE` on each release). Can be wrapped into an Android APK later with Capacitor.

## Tests
`npm install`, then `npm test`. The tests open the real app in headless Chromium and check:
- **Money logic** (`tests/money.test.js`): balances, ATM withdrawals, own transfers, savings, lending and write-offs, committees, investments, net worth, week/month/year edges, and the v1 → v2 data migration.
- **Boundary values** (`tests/boundaries.test.js`): zero, negative, decimal, huge and malformed amounts; empty and very long text; leap days and impossible dates; malformed or oversized backup files; 5,000 entries; full phone storage.
- **Security** (`tests/security.test.js`): script injection (XSS) through every text field and through backup files, SQL-style payloads, prototype pollution, the content security policy, no third-party code, and the service worker's scope.

They run on GitHub Actions on every push to `main`.
