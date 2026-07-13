# Installation Guide

Ledger runs two ways from one codebase. Install whichever fits — most
households install the phone PWA for daily use and keep the laptop server as
an optional home base.

## System requirements

| | Server build | Standalone PWA |
|---|---|---|
| OS | Windows 10/11 (start.bat), or any OS with Node manually | Android with Chrome ≥ 100 |
| Software | Node.js ≥ 18 (LTS recommended) | none |
| Disk | ~400 MB (dependencies + build) | a few MB of browser storage |
| Network | local Wi-Fi only; no internet needed at runtime | internet ONLY to install/update the app itself |

## A. Windows laptop (server build)

1. **Install Node.js**: download the LTS installer from <https://nodejs.org>,
   run it, accept the defaults. Verify: open Command Prompt, type
   `node --version` — any v18+ is fine.
2. **Get the code**: `git clone` the repository, or download the ZIP from
   GitHub and extract it.
3. **Run** `start.bat` (double-click). First run only, it executes
   `npm install` and `npm run build`; then it starts the server and opens
   <http://localhost:8765>.
4. The console prints a `http://192.168.x.x:8765` LAN address — phones on the
   same Wi-Fi can use the app at that address in a browser.

Data lives in `data/ledger.sqlite` next to the app. Back it up like any file,
or use the in-app JSON backup (Settings).

### Manual setup (any OS)

```bash
npm install
npm run build       # builds the frontend into dist/
npm run serve       # starts Express + SQLite on 0.0.0.0:8765
```

## B. Android phone (standalone PWA)

1. **One-time repository setting**: GitHub → **Settings → Pages → Source →
   "GitHub Actions"**. The included workflow (`.github/workflows/deploy.yml`)
   then builds and deploys the standalone app on every push to `main`.
2. Wait for the "Deploy PWA to GitHub Pages" action to go green (Actions tab).
3. On the phone, open `https://<your-user>.github.io/<repo>/` in Chrome.
4. Menu (⋮) → **Add to Home screen** → **Install**.

The installed app works fully offline. GitHub only ever serves the app files;
your financial data never leaves the phone.

## Development setup

```bash
npm install
npm run dev               # Vite dev server (frontend)
npm run serve             # backend for the server build (separate terminal)
npm test                  # unit tests (shared logic, <2s)
npm run lint              # ESLint
npm run verify            # full end-to-end verification of BOTH builds
npm run build:standalone  # standalone PWA -> dist-standalone/
```

`npm run verify` requires a Chromium binary; it uses
`/opt/pw-browsers/chromium` by default and honors `CHROMIUM_PATH`.

## Verifying an installation

- Server: `start.bat` window shows "Ledger is running", browser shows the
  welcome screen asking for a device name.
- PWA: the installed app opens to the same welcome screen with no network
  connection required afterwards (try flight mode).

## Common installation problems

| Symptom | Cause / fix |
|---|---|
| `start.bat` says Node.js is not installed | Install Node LTS from nodejs.org, then run start.bat again |
| `npm install` fails behind a proxy | Configure npm's proxy (`npm config set proxy …`) or install on a direct connection |
| Pages deploy fails in 2 seconds with no logs | The `github-pages` environment only allows deploys from `main` — push to `main`, not a feature branch |
| Pages URL shows README instead of the app | Settings → Pages → Source must be **GitHub Actions**, not "Deploy from a branch" |
| Phone can't reach `192.168.x.x:8765` | Phone and laptop must be on the same Wi-Fi; allow Node through the Windows firewall prompt |

More in the [Troubleshooting Guide](TROUBLESHOOTING.md).
