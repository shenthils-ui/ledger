// Thin better-sqlite3-compatible wrapper around a sql.js Database, so the
// shared schema/logic runs unchanged in the browser. Supports the subset the
// shared code uses: prepare().get/all/run(), exec(), transaction(), pragma().

function flattenParams(params) {
  const list = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
  return list.map((v) => {
    if (v === undefined) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v;
  });
}

export function wrapSqlJsDb(sqlDb) {
  let txDepth = 0;
  const handle = {
    prepare(sql) {
      return {
        get(...params) {
          const stmt = sqlDb.prepare(sql);
          try {
            const p = flattenParams(params);
            if (p.length) stmt.bind(p);
            if (stmt.step()) return stmt.getAsObject();
            return undefined;
          } finally {
            stmt.free();
          }
        },
        all(...params) {
          const stmt = sqlDb.prepare(sql);
          const out = [];
          try {
            const p = flattenParams(params);
            if (p.length) stmt.bind(p);
            while (stmt.step()) out.push(stmt.getAsObject());
            return out;
          } finally {
            stmt.free();
          }
        },
        run(...params) {
          const stmt = sqlDb.prepare(sql);
          try {
            const p = flattenParams(params);
            if (p.length) stmt.bind(p);
            stmt.step();
          } finally {
            stmt.free();
          }
          const changes = sqlDb.getRowsModified();
          const res = sqlDb.exec('SELECT last_insert_rowid() AS id');
          const lastInsertRowid = res[0] ? res[0].values[0][0] : 0;
          return { changes, lastInsertRowid };
        },
      };
    },
    exec(sql) {
      sqlDb.exec(sql);
    },
    // better-sqlite3 style: db.transaction(fn) returns a callable. Nested
    // calls use savepoints, mirroring better-sqlite3 semantics closely enough.
    transaction(fn) {
      return (...args) => {
        const name = `sp_${txDepth}`;
        if (txDepth === 0) sqlDb.exec('BEGIN');
        else sqlDb.exec(`SAVEPOINT ${name}`);
        txDepth++;
        try {
          const result = fn(...args);
          txDepth--;
          if (txDepth === 0) sqlDb.exec('COMMIT');
          else sqlDb.exec(`RELEASE ${name}`);
          return result;
        } catch (e) {
          txDepth--;
          if (txDepth === 0) sqlDb.exec('ROLLBACK');
          else sqlDb.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
          throw e;
        }
      };
    },
    pragma(str) {
      const res = sqlDb.exec(`PRAGMA ${str}`);
      if (!res[0]) return undefined;
      const { columns, values } = res[0];
      return values.map((row) => Object.fromEntries(row.map((v, i) => [columns[i], v])));
    },
    export() {
      return sqlDb.export();
    },
  };
  return handle;
}
