# Expense Manager

A small personal app to track expenses, savings and investments in PKR. It is an installable, offline-capable web app (PWA): open the link on your phone and choose **Add to Home screen** / **Install app**.

**Your data stays on your device.** The one exception is the optional monthly statement, which goes to a script in your own Google account. Use *Settings → Backup → Save backup* to keep a file on the device and *Share backup* to send a copy elsewhere (e.g. to Google Drive).

## Features
- Several bank accounts plus cash, each with its real starting balance
- A new entry asks what happened first: Spent (with a category), Received (salary, transfer, lent money returned, committee payout, investment money back, other) or Moved (ATM withdrawal to cash, own account, committee installment, investment, lending). Only Spent counts as spending
- Saved each month = income − spending, split into what stayed in accounts, committees, lending and investments
- Lending ledger per person with write-off; committees with installments, payout turn and what is still owed
- Loans, borrowing, committees and investments from before the start date: marked as already in the starting balance, they count in what is owed but leave the balances alone. A committee that began earlier asks what was already paid and received (`before.js`)
- Zakat helper: 2.5% of what you owned on your zakat date, with payments and a yearly reminder by the Islamic calendar (`zakat.js`)
- Credit cards: purchases count when made, bills with a reminder, what is owed kept apart from your money (`cards.js`)
- Money borrowed from people: not income, paid back without counting as spending, with a pay-back reminder (`borrow.js`)
- Recurring entries (rent, bills, salary, committee installments, investments): set up once, confirmed when due, with phone notifications in the Android app
- Weekly / monthly / yearly reports by category, payment method and account
- Investments with manually updated values, marked Growing / Stagnant / Losing
- Monthly report as a PDF: *Reports → Month → Export as PDF*, to save or share (`report-pdf.js`)
- Monthly account statement by email (optional, see below)
- App themes: gradient colours (eight ready-made, or your own pair) with an optional pattern, in light and dark
- Monthly budgets and a savings target: what can still be spent, and a warning before a category goes over (`budgets.js`)
- Advisor: suggestions worked out on the phone, such as a category above usual, a budget that will run out, bills your balance may not cover, and too little safety money (`advisor.js`)
- The advisor's plan for the month: usual income less bills and everyday spending, which can become your budgets with one tap (`advisor-plan.js`)
- Advisor checks on savings, investments, card bills, and money lent or borrowed (`advisor-savings.js`)
- Advisor settings: how many months of spending to keep at hand, and a phone reminder when the new plan is ready (`advisor-settings.js`)
- Return per year for each investment, judged against a savings rate you choose (`returns.js`)
- Search across all months, with filters (`search.js`)
- Automatic daily backup to your own Google Drive, through the same script as the monthly statement (`drive-backup.js`)
- App lock in the Android app, with the phone's own fingerprint, face or PIN (`lock.js`, `AppLockPlugin.java`)
- JSON backup: save to the device, share a copy, restore after seeing what is in the file, and a reminder after 30 days without a backup (`backup.js`)
- *Recently deleted* in Settings: deleted items can be restored for 30 days. *Delete all data* asks you to type DELETE and keeps a full copy there first

## Tech
Plain HTML, CSS and JavaScript, no build step. Data in `localStorage`. `sw.js` caches the app for offline use (bump `CACHE` on each release). The same files are also packaged as an Android app with Capacitor (see below).

## Android app
The `android/` folder is a [Capacitor](https://capacitorjs.com) project that bundles the web app into an APK, installed directly (no Play Store).

- **Download:** the latest APK is always at https://github.com/mumarkh/expense-manager/releases/download/android-latest/expense-manager.apk. Open it on the phone and allow installing from that app when Android asks. Installing a newer APK updates the app and keeps your data.
- **Build:** the *Android APK* workflow builds it on every push to `main` and publishes it to the `android-latest` release. Pull requests get the APK as a run artifact.
- **Signing:** the repository secret `ANDROID_SIGNING` holds `<password>:<base64 keystore>`. Every release must use the same key, or Android refuses to update the installed app. Keep a copy of the keystore somewhere safe.
- **Virus scan:** before publishing, the workflow has VirusTotal check the APK (`scripts/scan-apk.mjs`). If any antivirus program flags it, nothing is published. It needs the repository secret `VT_API_KEY`, a free key from virustotal.com; without it the release goes out unscanned, with a warning.
- **Local build:** Node 24, JDK 21 and the Android SDK, then `npm install && npm run android:sync && cd android && ./gradlew assembleRelease`.
- Data does not move between the browser version and the app by itself: use *Save backup* in one and *Restore backup* in the other. In the app, *Save backup* asks Android where to put the file (`BackupFilePlugin.java`) and *Share backup* opens the share sheet.
- Android-only behaviour lives behind the `NATIVE` flag: the back button, and no service worker.

## Monthly statement
On the 1st of each month (between 8 and 9 am) an account statement for the month before is emailed as a message with a PDF attached. The app builds both (`statement.js`, `statement-pdf.js`). A script in your own Google account, [`google/monthly-statement.gs`](google/monthly-statement.gs), keeps the latest copy and sends it. Set it up in *Settings → Monthly statement*, which lists the steps.

- The app updates the script's copy a few seconds after each change, and once a day when opened. Entries made without internet are included once the app has been opened online.
- The script deletes its copy after sending. If the statement was not ready on the 1st, it goes out the morning after the app next connects.
- Connect only one device, because each connected device replaces the other's statement.
- The web app URL works like a password: anyone who has it could replace your statement or send email through the script. It is stored on the device and left out of backups.

## Tests
`npm install`, then `npm test`. The tests open the real app in headless Chromium and check:
- **Money logic** (`tests/money.test.js`): balances, ATM withdrawals, own transfers, savings, lending and write-offs, committees, investments, net worth, week/month/year edges, and the v1 → v2 data migration.
- **Boundary values** (`tests/boundaries.test.js`): zero, negative, decimal, huge and malformed amounts; empty and very long text; leap days and impossible dates; malformed or oversized backup files; 5,000 entries; full phone storage.
- **Monthly statement** (`tests/statement.test.js`, `tests/statement-mail.test.js`): figures, connecting, syncing, and the Google script run against stand-ins for Google's services.
- **Report PDF** (`tests/report-pdf.test.js`): figures, the comparison with the month before, saving and sharing.
- **Deleting** (`tests/deleting.test.js`): typed confirmation, the 30-day limit, restoring items with what they belong to, and full copies when space runs out.
- **Security** (`tests/security.test.js`): script injection (XSS) through every text field and through backup files, SQL-style payloads, prototype pollution, the content security policy, no third-party code, and the service worker's scope.

They run on GitHub Actions on every push to `main`.
