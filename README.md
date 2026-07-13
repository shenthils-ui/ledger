# Ledger

A local-first, privacy-first family budgeting app. Ledger shows a two-adult
household where its money comes from and goes to, with as little manual entry
as possible: drop in a bank statement CSV once a month, tap a category for each
*new* payee the first time it appears, and read the monthly overview. Recurring
payees categorize themselves through learned rules.

**No cloud, no accounts, no external servers, no analytics, no network calls at
runtime.** All data stays on your own devices.

**Documentation:** [Quick start](docs/QUICKSTART.md) ·
[Installation](docs/INSTALL.md) · [Configuration](docs/CONFIGURATION.md) ·
[User guide](docs/USER_GUIDE.md) · [Developer guide](docs/DEVELOPER_GUIDE.md) ·
[Troubleshooting](docs/TROUBLESHOOTING.md) · [Changelog](CHANGELOG.md)

One codebase, two ways to run it:

1. **On a Windows laptop** — a small local server + SQLite database, started by
   double-clicking `start.bat`. Phones on the same Wi-Fi can use it in the browser.
2. **As a standalone Android app (PWA)** — installed from your GitHub Pages URL,
   it needs no laptop or server at all. All data lives in the phone's own
   browser storage (SQLite compiled to WebAssembly, persisted to IndexedDB).

Both use the identical data format: a backup exported from either one imports
cleanly into the other.

---

## Privacy note about syncing (read this once)

Two phones stay in sync by exchanging small text bundles through your messaging
app (WhatsApp in practice) via the Android share sheet. Because sync reuses the
messaging-app channel, **your transaction data travels inside chat messages and
is stored in both phones' chat history and in any messaging-app backups**
(encrypted in transit by the messaging app). This is a property of the
transport, not a leak — but you should know it. The sync engine is
transport-agnostic, so a future QR-code or same-Wi-Fi hand-off can carry the
identical bundles without changing the app.

---

## Setup

### 1. The laptop version (Windows)

1. Install Node.js if you don't have it: download the **LTS** version from
   <https://nodejs.org> and click through the installer.
2. Double-click **`start.bat`**. The first run installs dependencies and builds
   the app (a few minutes); later runs start instantly.
3. Your browser opens <http://localhost:8765>. The console window also prints a
   `http://192.168.x.x:8765` address — phones on the same Wi-Fi can open that.
4. Data is stored in `data/ledger.sqlite` next to the app.

### 2. The phone version (standalone PWA)

One-time repository setting: on GitHub go to **Settings → Pages → Source** and
choose **"GitHub Actions"**. From then on, every push to `main` builds and
deploys the app automatically to `https://<your-user>.github.io/<repo>/`.

On each Android phone:

1. Open the Pages URL in **Chrome**.
2. Menu (⋮) → **Add to Home screen** → **Install**.
3. Open the installed Ledger app, give the device a name (e.g. "Anna's phone"),
   and add at least one account.

After installing it works fully offline — the app never talks to the network
again. GitHub only serves the app files; your data never leaves the phone.

---

## The monthly workflow

1. Download a CSV statement from your bank on the phone (or laptop).
2. **Import → Bank CSV** — pick the file. The first time you map the columns
   with a live preview (the defaults fit a common Belgian layout: semicolon
   delimiter, comma decimals, DD/MM/YYYY — adjust and confirm). The mapping is
   saved as a profile; next month the app recognizes the file and skips
   straight to the preview.
3. Re-importing an overlapping statement is safe: rows are fingerprinted and
   the app reports "X new, Y already present".
4. **Register** — tap the amber "Tap to categorize" chips. Each tap offers to
   create a rule so that payee is automatic forever after. (Honest limit: a
   brand-new payee always costs one tap the first time. Coverage rises as
   recurring payees accumulate — it is not automatic on the very first
   statement.)
5. **Overview** — income, spending by category, net, and optional targets.

### Seeding from your old budgeting sheet

**Import → Old sheet** takes a CSV export of your old spreadsheet through the
same column mapper. If the sheet has a category column, matching category names
are reused, unknown ones are created, and each payee→category pair becomes a
seed rule — so bank imports inherit your past choices from day one. The default
column layout (`Date, Description, Amount, Category`) is an assumption; adjust
the mapping to your real sheet.

### Grocery detail from Restock

**Import → Restock** imports Restock's `restock_purchases` export. Grocery
baskets whose store, total (±1 €) and date (±3 days) match a Groceries bank
transaction show up as a 🧺 drill-down under that transaction. The bank amount
stays the single source of truth — basket detail is display only, never double
counted.

---

## Two-phone sync

- On phone A: **Overview → "Share sync with partner"** (also in Settings) and
  send it to your partner in WhatsApp. The message is a short summary line plus
  one `LDGR1:` machine line containing transactions from the last 120 days,
  plus all categories, rules and the accounts they reference.
- On phone B: share the message from WhatsApp **to Ledger** (Android share
  sheet), or copy-paste it into **Import → Sync**. You get a preview
  ("From Anna's phone: N new, M already present") and apply it in one step.
- Applying is idempotent — importing the same bundle twice changes nothing, and
  overlapping bundles are expected and harmless. A joint-account statement
  imported on both phones does not create duplicates (same fingerprints).
- The Overview footer shows "Last exchange with <name>: N days ago" so you
  notice drift.

**What syncs:** transactions (last 120 days per bundle), categories, rules, and
the accounts referenced by those transactions.
**What does not sync:** import profiles, targets, Restock grocery detail,
device settings. Use a full backup to move those.
**Conflict rule (v1):** if the same transaction is categorized differently on
the two phones, the last import wins for the category field only. Amounts and
dates never change after insert.

---

## Backups & moving data between devices

- **Settings → Download full backup (JSON)** — everything: accounts,
  transactions, rules, targets, profiles, grocery detail.
- **Settings → Import full backup** — replaces *all* data on the device with
  the backup (in one transaction, with a format version check). The device's
  own identity (name/ID) is kept.
- The format is identical on both builds, so this is also how you move between
  laptop and phone.
- **Settings → Export register as CSV** (also on the Register screen, honoring
  the current filters) for spreadsheets or your accountant.

---

## Development

```bash
npm install
npm run dev                # dev server (server-backed mode needs `npm run serve` too)
npm test                   # unit tests for the shared data layer (<2s)
npm run lint               # ESLint
npm run build              # server-build frontend  -> dist/
npm run build:standalone   # standalone PWA        -> dist-standalone/
npm run serve              # start the Express server (serves dist/)
npm run verify             # unit tests + full Playwright verification of BOTH builds
npm run icons              # regenerate PNG app icons
```

- `shared/` is the single source of truth: the SQLite schema (with
  `schema_version` + migration path) and **all** business logic as functions
  over a db handle. The server runs it on better-sqlite3; the browser runs the
  exact same code on sql.js through a thin compatibility shim
  (`src/engine/shim.js`). Never two implementations.
- `src/api.js` decides at build time (statically defined `VITE_STANDALONE`)
  whether calls go to `fetch()` or the in-browser engine; the dead branch is
  tree-shaken, so the server build ships no WebAssembly.
- `scripts/verify.mjs` drives the standalone build in real Chromium under a
  simulated GitHub Pages subpath (404-semantics), proving: zero non-local
  requests, IndexedDB persistence across reloads, deep links before and after
  the service worker exists, full offline operation, and the app-specific
  acceptance tests (CSV import + dedup, rule learning, Restock reconciliation,
  two-phone convergence, transfer exclusion, share target). It then exercises
  the server build end-to-end. Run it after every change.

### Money & matching internals

- Amounts are **integer cents** everywhere; no floats touch money.
- Transaction fingerprints (the dedup key for both CSV re-imports and
  cross-device sync) use a stable `account_key` — a hash of the account's
  owner label + name — so both phones compute identical fingerprints. With a
  mapped bank reference: `ref:<account_key>:<reference>`; otherwise a hash of
  account, date, amount, normalized payee/description and a same-day sequence
  number.
- Not in v1 (by design): bank API connections, CODA files, OCR, investments,
  forecasting, charts libraries, notifications, user accounts, multi-currency,
  iOS.
