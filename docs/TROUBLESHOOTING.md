# Troubleshooting Guide

## Build & install

**`start.bat` closes immediately / says Node is missing** — install Node.js
LTS from nodejs.org, reopen `start.bat`. If it still fails, open Command
Prompt in the folder and run `npm install` then `npm run build` to see the
real error.

**`npm install` fails on better-sqlite3** — you're likely on an unusual
platform without prebuilt binaries; install build tools (`npm install -g
windows-build-tools` era is over — modern Node ships what's needed on
Windows; on Linux install `python3 make g++`).

**Pages deploy job fails within seconds, no logs** — the `github-pages`
environment restricts deploys to `main`. Push/merge to `main`. Also confirm
Settings → Pages → Source is **GitHub Actions**.

**Deployed page is blank at `https://user.github.io/repo/`** — the workflow
derives the base path from the repo name automatically; if you renamed the
repo, re-run the workflow so assets are rebuilt for the new subpath.

## Runtime — standalone PWA

**"Ledger failed to start" screen** — the on-device database failed to open.
Reload once (the screen has a button). If it persists, your browser storage
may be corrupted or full: check free storage, or as a last resort clear the
site's data (Settings → Site settings → github.io → Clear) and restore your
JSON backup.

**App doesn't work offline** — open it online once after install so the
service worker finishes caching (a second of background work), then it's
permanent. Chrome's "Lite mode"/data savers can also delay SW installs.

**"Add to Home screen" doesn't offer Install** — must be Chrome (not a
WebView), over HTTPS (GitHub Pages is), and visited at the exact Pages URL.

**Share from WhatsApp doesn't list Ledger** — the share target registers at
install time; uninstall the PWA, reload the Pages URL in Chrome, reinstall.
Copy-paste into Import → Sync always works meanwhile.

**Phone storage warning / data loss worry** — browser storage for an installed
PWA is durable, but a JSON backup (Settings) is your safety net; export it
monthly. Restores work on the welcome screen of a fresh install.

## Runtime — server build

**"Can't reach the Ledger server" screen** — the frontend loaded but the
backend isn't answering: `start.bat` window closed, laptop asleep, or the
phone left the Wi-Fi. Start the server / rejoin the network and hit *Try
again*.

**Phones can't connect to the LAN URL** — same Wi-Fi? Windows Firewall may
have blocked Node the first time; allow it (Control Panel → Windows Defender
Firewall → Allow an app) or re-run and accept the prompt.

**"database is locked"** — you opened the SQLite file in another tool while
the server is running. Close it; the server uses WAL but external writers can
still conflict.

## Imports

**Preview shows wrong amounts (100× too big) or all rows flagged red** — the
separator settings don't match the file. Typical fixes: decimal comma↔dot,
thousands separator, delimiter, date format. Nothing imports until rows parse
cleanly, so bad settings can't corrupt data — amounts with a mis-grouped
thousands separator are rejected per row, not guessed.

**"0 new, N already present" but you expected new rows** — you're importing a
statement range you already imported (or your partner synced it to you).
That's dedup working; nothing to fix.

**Some rows skipped** — the result says how many; scroll the preview for rows
highlighted red to see the reason (unparseable date/amount). Fix the format
or, for genuinely broken lines, let them skip.

**Old-sheet import created odd categories** — category names are taken
verbatim from the sheet's category column. Archive unwanted ones (Categories
& Rules → tap) and edit the seeded rules.

## Sync

**"No Ledger sync bundle found in that text"** — the paste is missing the
`LDGR1:` token (partial copy). Copy the whole message including that line.

**"The LDGR1 token is damaged"** — the messaging app truncated a very large
bundle. Send again, or move a full backup file instead (Settings). The share
modal warns when a bundle is large enough to risk this.

**Partner's transactions land in a new duplicate account** — account matching
is by owner label + name. If phone A calls it ("Joint", "joint") and phone B
created ("Joint account", "joint"), they're different accounts. Rename one to
match the other in Settings → Accounts, then re-apply the bundle; the rename
merges future syncs (existing synced rows can be re-pointed by re-importing).

## Recovery procedures

- **Wrong bulk categorize** — filter the Register to that category, select
  all affected, re-categorize (decline the rule offer if it was the rule that
  was wrong; fix the rule in Categories & Rules).
- **Bad rule mis-categorizing everything** — Categories & Rules → fix or
  delete the rule; then Register → filter by the wrong category → bulk
  re-categorize. Rules never overwrite already-categorized rows on their own.
- **Factory reset** — Settings → Danger zone → Reset all data (double
  confirmation). Restores of a JSON backup are available from the welcome
  screen afterwards.

## Logging

The server prints request errors to its console window. The web app surfaces
errors inline (red banners) and to the browser console; when reporting a bug,
open DevTools → Console and copy anything red, plus the steps that caused it.
