# Quick Start

Productive in under ten minutes. Pick the way you want to run Ledger — phone
(recommended) or laptop — then do your first import.

## Option A: On your Android phone (no computer needed after setup)

1. **One-time, on GitHub:** repository **Settings → Pages → Source → "GitHub
   Actions"**. Every push to `main` then deploys automatically.
2. On the phone, open `https://<your-user>.github.io/<repo>/` in **Chrome**.
3. Menu (⋮) → **Add to Home screen** → **Install**.
4. Open the installed **Ledger** app.

## Option B: On a Windows laptop

1. Install Node.js LTS from <https://nodejs.org> (click through the installer).
2. Double-click **`start.bat`** in the project folder. The first run installs
   and builds (a few minutes); afterwards it starts instantly.
3. Your browser opens <http://localhost:8765>.

## First launch (either version)

1. **Device name** — e.g. "Anna's phone". Your partner sees this name when you
   sync. (Replacing a phone? Tap *"Restore from a backup file instead"*.)
2. **First account** — e.g. "Joint current account", owner label `joint`.

## Your first import (2 minutes)

1. Download a CSV statement from your bank's app or website.
2. In Ledger: **Import → Bank CSV → Choose CSV file**.
3. Check the live preview. If dates or amounts look wrong, adjust the format
   fields (delimiter, decimal separator, date format) until the preview is
   right — the defaults fit a common Belgian layout (semicolon, comma decimal,
   DD/MM/YYYY).
4. Pick the account, give the bank a label, tap **Import**.
5. Go to **Register** and tap the amber **"Tap to categorize"** chips. Leave
   *"Always use this category…"* ticked — that payee is now automatic forever.

## Read the result

Open **Overview**: income, spending by category, and net for the month.
That's the whole monthly routine: *import → tap new payees → read overview*.

## Next steps

- Second phone? Install the PWA there too, then use **Share sync** — see the
  [User Guide](USER_GUIDE.md#two-phone-sync).
- Old budgeting spreadsheet? Seed history via **Import → Old sheet** — your
  past categories become rules.
