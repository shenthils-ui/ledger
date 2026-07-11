// In-browser data engine for the standalone build: sql.js (SQLite as wasm)
// behind the better-sqlite3 shim, running the exact same shared schema and
// logic as the server build. Persisted to IndexedDB, debounced after writes
// and flushed on visibilitychange/pagehide.

import { wrapSqlJsDb } from './shim.js';
import { loadBytes, saveBytes } from './idb.js';
import { migrate } from '../../shared/schema.js';
import { createApi } from '../../shared/logic.js';

const PERSIST_DEBOUNCE_MS = 400;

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

  let timer = null;
  let dirty = false;

  async function flush() {
    if (!dirty) return;
    dirty = false;
    if (timer) { clearTimeout(timer); timer = null; }
    await saveBytes(db.export());
  }

  function schedulePersist() {
    dirty = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { flush().catch(console.error); }, PERSIST_DEBOUNCE_MS);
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
    call(method, args) {
      const result = api.call(method, args);
      schedulePersist();
      return result;
    },
    flush,
  };
}
