# Developer Guide

## Architecture in one paragraph

One codebase, two build targets. ALL data logic — SQL schema, migrations, and
every feature — lives in `shared/` as plain functions over a db handle. The
server build runs that code on better-sqlite3 behind one Express RPC endpoint;
the standalone build runs the *same* code on sql.js (SQLite as WebAssembly)
behind a thin better-sqlite3-compatible shim, persisted to IndexedDB. The UI
is identical in both and talks through a single `rpc(method, args)` function
whose transport is chosen at build time. Never two implementations.

```
shared/           the single source of truth
  constants.js      every tunable named constant
  util.js           pure helpers: money (integer cents), dates, CSV,
                    normalization, hashing, base64url
  schema.js         SQL schema + migrations (schema_version) + seed data
  logic.js          every feature as functions over a db handle + createApi()
server/
  index.js          Express + better-sqlite3; POST /api/rpc; serves dist/
src/
  api.js            THE build-time switch: fetch() vs in-browser engine
  engine/
    shim.js         better-sqlite3-compatible wrapper over sql.js
    idb.js          IndexedDB load/save of the SQLite image
    engine.js       boot, migrate, immediate persistence policy
  App.jsx           bootstrap, first launch, routing, nav
  components.jsx    Modal, CategorySelect, Money, share/download helpers
  screens/          Overview, Register, Import, Rules, Settings
scripts/
  test-logic.mjs    unit tests for shared/ (npm test)
  verify.mjs        full E2E verification of BOTH builds (npm run verify)
  make-icons.mjs    dependency-free PNG icon generator
  fixtures/         synthetic test data (never real user data)
```

## Key design decisions (and why)

- **Positional SQL parameters only.** Keeps the sql.js shim tiny. If you add
  queries, use `?`, never named parameters.
- **Integer cents everywhere.** `parseAmountToCents` parses string-wise; no
  float ever touches money. Display formatting lives in `formatCents`.
- **Fingerprints use `account_key`** (hash of owner label + name), not the
  local numeric account id, so two phones compute identical fingerprints for
  the same statement row. This single key powers CSV re-import dedup AND
  cross-device sync dedup.
- **Build-time transport switch.** `vite.config.js` `define`s
  `import.meta.env.VITE_STANDALONE` statically so Rollup tree-shakes the dead
  branch: no wasm in the server build (verified in CI/verify), no fetch path
  in the standalone build.
- **Immediate persistence in the standalone engine.** Mutating API calls
  await the IndexedDB write before resolving (`READ_ONLY_METHODS` in
  `engine.js` lists the exceptions). Exporting the whole image costs a few ms
  at family scale and eliminates lost-write races. If you add an API method,
  add it to that set ONLY if it cannot write.
- **The subpath rule.** Everything derives from `VITE_BASE`: Vite `base`,
  manifest `start_url`/`scope`/`share_target.action`, router basename, SW
  `navigateFallback`. `App.jsx` also canonicalizes `/<repo>` → `/<repo>/`
  because a URL without the trailing slash is OUTSIDE the service-worker scope
  (a real offline-breaking bug found in verification — keep that effect).

## Coding conventions

- Plain ESM JavaScript, 2-space indent, single quotes; React function
  components with hooks; Tailwind utility classes with a few shared component
  classes in `src/index.css` (`btn`, `input`, `card`, `label`).
- Every interactive element the E2E suite touches carries a `data-testid`.
- Comments explain constraints and "why", not "what".
- Run `npm run lint` before committing; the deploy workflow enforces it.

## Testing strategy

Three layers, all local and deterministic:

1. **Unit** (`npm test`, <2s): `scripts/test-logic.mjs` exercises `shared/`
   over better-sqlite3 in memory, including regression cases for every fixed
   bug (parameter-limit chunking, thousands-separator guard, transfer
   unmarking, hostile backup columns, prototype-name dispatch, CSV formula
   injection).
2. **End-to-end** (`npm run verify`, ~2 min): builds both targets, then drives
   the standalone build in real Chromium under a simulated GitHub Pages
   subpath with 404 semantics — the six acceptance tests from the product
   spec, zero-external-request proof, IndexedDB persistence across reloads,
   deep links before/after the service worker exists, full offline via a real
   server shutdown, plus the server build end-to-end (RPC, UI, backup
   round-trip). It fails on any uncaught page error.
3. **CI**: the Pages workflow runs lint + unit tests before building; a broken
   commit cannot deploy.

When you change `shared/`, run 1 then 2. When you change UI, run 2.

## Adding a feature (the shape to follow)

1. Schema change? Append a migration to `MIGRATIONS` in `shared/schema.js`
   and bump `SCHEMA_VERSION` in `shared/constants.js`. Never edit migration 1.
2. Implement the logic as a function `(db, args) => result` in
   `shared/logic.js`; register it in `createApi`. Decide: is it read-only?
   If yes, add to `READ_ONLY_METHODS` in `src/engine/engine.js`.
3. Call it from the UI via `rpc('yourMethod', {...})`.
4. Unit-test it in `scripts/test-logic.mjs`; extend `verify.mjs` if it has a
   user-visible flow worth driving.
5. If it must sync between phones, extend the bundle build/apply pair and
   bump `SYNC_BUNDLE_VERSION` only for breaking changes (v1 parsers reject
   unknown versions).

## CI/CD

`.github/workflows/deploy.yml`: on push to `main` → npm ci → lint → unit
tests → `VITE_BASE="/<repo>/" npm run build:standalone` → upload
`dist-standalone` → deploy-pages. The auto-created `github-pages` environment
only permits deploys from `main`.

## Debugging

- **Browser**: `window.__ledgerRpc(method, args)` in DevTools talks straight
  to the engine (both builds) — e.g.
  `await __ledgerRpc('queryTransactions', {limit: 5})`.
- **Standalone storage**: DevTools → Application → IndexedDB →
  `ledger-standalone`. Delete it for a factory reset during development.
- **Server**: the SQLite file is plain — inspect with any SQLite client while
  the server is stopped (WAL mode).
- **Verify failures**: the script prints `[pageerror]` lines and named check
  failures; run headed by editing `chromium.launch` if you need to watch.
