// In-browser data engine for the standalone build: sql.js (SQLite as wasm)
// behind the better-sqlite3 shim, running the exact same shared schema and
// logic as the server build. The database image is persisted to IndexedDB.
//
// Persistence model: every MUTATING call is persisted immediately and the
// call does not resolve until the write is durable. Exporting the whole image
// costs a few ms at family scale and removes the entire class of "acted, then
// closed the app before a debounce fired" data loss. Read-only calls skip it.
// visibilitychange/pagehide flushes remain as a belt-and-braces backstop.

import { wrapSqlJsDb } from './shim.js';
import { loadBytes, saveBytes } from './idb.js';
import { migrate } from '../../shared/schema.js';
import { createApi } from '../../shared/logic.js';

const READ_ONLY_METHODS = new Set([
  'getBootstrap', 'listPeers', 'listAccounts', 'listCategories', 'listRules',
  'listProfiles', 'listTargets', 'matchProfile', 'previewImport',
  'previewSyncBundle', 'queryTransactions', 'monthlyOverview',
  'getGroceryBasket', 'exportBackup', 'exportRegisterCsv',
]);

let enginePromise = null;

export function getEngine() {
  if (!enginePromise) enginePromise = init();
  return enginePromise;
}

async function init() {
  // dynamic imports keep sql.js and the wasm binary out of the server build
  const initSqlJs = (await import('sql.js')).default;
  const wasmUrl = (await import('sql.js/dist/sql-wasm.wasm?url')).default;
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });

  const existing = await loadBytes();
  const sqlDb = existing ? new SQL.Database(existing) : new SQL.Database();
  const db = wrapSqlJsDb(sqlDb);
  migrate(db);

  let dirty = false;
  let persisting = null;

  async function flush() {
    if (!dirty) return;
    // coalesce concurrent flushes into one write of the latest state
    if (persisting) await persisting;
    if (!dirty) return;
    dirty = false;
    persisting = saveBytes(db.export());
    try {
      await persisting;
    } finally {
      persisting = null;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush().catch(console.error);
  });
  window.addEventListener('pagehide', () => { flush().catch(console.error); });

  if (!existing) {
    dirty = true;
    await flush(); // persist the freshly seeded database immediately
  }

  const api = createApi(db);
  return {
    async call(method, args) {
      const result = api.call(method, args);
      if (!READ_ONLY_METHODS.has(method)) {
        dirty = true;
        await flush();
      }
      return result;
    },
    flush,
  };
}
