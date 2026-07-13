# Changelog

All notable changes to Ledger. Format loosely follows Keep a Changelog;
versions are dates until there is a reason for semantic versions.

## 2026-07-13 — Production hardening review

### Fixed
- **Amount parsing**: a mis-configured thousands separator (e.g. `12.50` read
  with dot-thousands) is now a visible per-row error instead of a silently
  100×-inflated amount.
- **Transfers**: un-marking a transfer clears the "Internal transfer" category
  and re-runs rules, so the pair correctly re-enters monthly totals.
- **Large imports**: SQL `IN` clauses are chunked; imports beyond ~1000 rows
  (old-sheet history seeding) no longer risk the SQLite bound-parameter limit.
- **Standalone persistence**: mutating actions now persist to IndexedDB
  *before* completing, removing a ~400 ms window where closing the app right
  after an action could lose it.

### Security
- Backup restore validates column names against the real schema; hostile or
  unknown columns in a backup file are ignored, never interpolated into SQL.
- Register CSV export neutralizes spreadsheet formula injection (`=`, `@`, `+`
  prefixes in payee/description open as text in Excel/Sheets).
- RPC dispatch rejects prototype method names (`constructor`, …).

### Added
- **Restore from backup at first launch** — a replacement phone can restore
  directly from the welcome screen.
- **Register paging** — "Show more" beyond 500 rows instead of silent
  truncation; selections reset when filters change so bulk actions can't hit
  hidden rows.
- Warning when a sync bundle approaches messaging-app size limits.
- Unit test suite (`npm test`, 41 checks) and ESLint (`npm run lint`); the
  Pages deploy is now gated on both.
- Full documentation set under `docs/` (install, configuration, quick start,
  user guide, developer guide, troubleshooting) and this changelog.

### Accessibility
- Modals: Escape closes, `role="dialog"`/`aria-modal`/labels.

## 2026-07-12 — Initial release

- Local-first family budgeting app, one codebase, two builds: Windows local
  server (Express + better-sqlite3, `start.bat`) and standalone Android PWA
  (sql.js in-browser engine, IndexedDB persistence, full offline).
- Configurable bank-CSV importer with live preview, saved per-bank profiles,
  and fingerprint dedup ("X new, Y already present").
- Learned categorization rules (one tap per new payee), bulk categorize,
  transfers excluded from totals, manual entry.
- Monthly overview with CSS-only category bars, optional targets,
  uncategorized shortcut.
- Old-spreadsheet importer that seeds history and rules.
- Restock grocery reconciliation (basket drill-down, never double counted).
- Two-phone sync via LDGR1 share bundles over any messaging app; Android
  share-target integration; idempotent, fingerprint-deduplicated.
- Full JSON backup/restore identical across builds; register CSV export.
- GitHub Pages deployment workflow; PWA installable at the Pages URL.
- End-to-end verification suite (43 checks) driving both builds in real
  Chromium, including offline and two-device convergence.
