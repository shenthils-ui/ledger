# Configuration Guide

Ledger is deliberately light on configuration — there are no accounts, no
external services, and no config files to maintain. Everything below is
optional.

## Server build (environment variables)

Set these before `node server/index.js` (or in the `start.bat` window):

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8765` | HTTP port the server listens on (0.0.0.0) |
| `LEDGER_DB` | `<repo>/data/ledger.sqlite` | Path of the SQLite database file |
| `LEDGER_DIST` | `<repo>/dist` | Directory of the built frontend it serves |

Example:

```bash
PORT=9000 LEDGER_DB=/srv/ledger/family.sqlite node server/index.js
```

## Build-time variables

| Variable | Used by | Meaning |
|---|---|---|
| `VITE_BASE` | `vite build` / `vite build --mode standalone` | Base URL path. The Pages workflow sets it to `/<repo-name>/`; defaults to `/`. Manifest `start_url`/`scope`, the router basename, asset URLs, and the share-target action all follow it. |
| `CHROMIUM_PATH` | `npm run verify` | Chromium binary for the Playwright verification run |

The standalone/server split is chosen by build mode, not by env:
`npm run build` (server, no WebAssembly in the output) vs
`npm run build:standalone` (in-browser SQLite engine, wasm precached).

## In-app settings

Settings screen: device name, accounts, saved import profiles, backup
export/import, register CSV export, reset-all. Categories, rules and monthly
targets live on the Categories & Rules screen. Tunable business constants
(reconciliation tolerance/window, sync window) are named constants in
`shared/constants.js` — change them there and rebuild.

## Authentication & security posture

There is none, by design: the server binds to `0.0.0.0` so phones on the same
Wi-Fi can reach it, and anyone on that network can use the app. This matches
the product's threat model (a private home network, household data). Do NOT
port-forward the server to the internet. If you need remote access, use the
standalone PWA instead — it needs no server at all.

## Production recommendations

- Prefer the standalone PWA per phone + occasional sync bundles; it has no
  server to keep running and no network surface at all.
- Export a JSON backup (Settings) monthly and keep it somewhere safe; it
  restores onto any device, either build.
- Keep the repository private if you fork it with any personal defaults —
  though the app itself never embeds your data in the repo or the deploy.
