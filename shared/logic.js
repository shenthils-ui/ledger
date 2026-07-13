// ALL business logic, as functions over a db handle. The db handle is either
// better-sqlite3 (server build) or the sql.js shim (standalone build) — both
// expose prepare().get/all/run(), exec(), transaction(). Positional params only.

import {
  RECONCILE_DATE_WINDOW_DAYS,
  RECONCILE_AMOUNT_TOLERANCE_CENTS,
  SYNC_WINDOW_DAYS,
  SYNC_BUNDLE_VERSION,
  SYNC_PREFIX,
  BACKUP_FORMAT_VERSION,
  SCHEMA_VERSION,
} from './constants.js';
import {
  normalizeText, stableHash, accountKey, parseAmountToCents, formatCents,
  parseDateWithFormat, todayIso, isoAddDays, isoDayDiff,
  encodeBase64Url, decodeBase64Url, parseCsv, toCsv, randomDeviceId,
} from './util.js';
import { getMetaValue, setMetaValue, migrate } from './schema.js';

function nowIso() { return new Date().toISOString(); }

// SQLite caps the number of bound parameters per statement; large imports
// (e.g. seeding years of history from an old sheet) must not hit it.
const SQL_PARAM_CHUNK = 400;

function chunked(arr, size = SQL_PARAM_CHUNK) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function nextTxnId(db) {
  const deviceId = getMetaValue(db, 'device_id');
  const counter = parseInt(getMetaValue(db, 'txn_counter') || '0', 10) + 1;
  setMetaValue(db, 'txn_counter', String(counter));
  return `${deviceId}-${counter}`;
}

// ============================== meta / settings ==============================

export function getBootstrap(db) {
  return {
    device_id: getMetaValue(db, 'device_id'),
    device_name: getMetaValue(db, 'device_name'),
    schema_version: getMetaValue(db, 'schema_version'),
    accounts: listAccounts(db),
    categories: listCategories(db),
    peers: listPeers(db),
    txn_count: db.prepare('SELECT COUNT(*) AS c FROM transactions').get().c,
  };
}

export function setDeviceName(db, { name }) {
  setMetaValue(db, 'device_name', String(name || '').trim());
  return { ok: true };
}

export function resetAll(db) {
  const tables = ['transactions', 'rules', 'targets', 'ext_grocery', 'sync_log',
    'peers', 'import_profiles', 'accounts', 'categories', 'meta'];
  const run = db.transaction(() => {
    for (const t of tables) db.exec(`DELETE FROM ${t}`);
  });
  run();
  migrate(db); // re-init schema_version, identity, seed
  return { ok: true };
}

export function listPeers(db) {
  return db.prepare('SELECT device_id, name, last_exchange_at FROM peers ORDER BY last_exchange_at DESC').all();
}

// ============================== accounts ==============================

export function listAccounts(db) {
  const rows = db.prepare('SELECT * FROM accounts ORDER BY name').all();
  return rows.map((a) => ({ ...a, account_key: accountKey(a.owner_label, a.name) }));
}

export function addAccount(db, { name, owner_label = '', kind = 'checking' }) {
  const n = String(name || '').trim();
  if (!n) throw new Error('Account name is required');
  db.prepare('INSERT INTO accounts (name, owner_label, kind, currency, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(n, String(owner_label || '').trim(), kind, 'EUR', nowIso());
  return listAccounts(db);
}

export function updateAccount(db, { id, name, owner_label, kind }) {
  db.prepare('UPDATE accounts SET name = ?, owner_label = ?, kind = ? WHERE id = ?')
    .run(String(name).trim(), String(owner_label || '').trim(), kind, id);
  return listAccounts(db);
}

export function deleteAccount(db, { id }) {
  const used = db.prepare('SELECT COUNT(*) AS c FROM transactions WHERE account_id = ?').get(id).c;
  if (used > 0) throw new Error('Account has transactions and cannot be deleted');
  db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
  return listAccounts(db);
}

// ============================== categories ==============================

export function listCategories(db) {
  return db.prepare('SELECT * FROM categories ORDER BY type, sort, name').all();
}

export function addCategory(db, { name, type = 'expense', parent_id = null }) {
  const n = String(name || '').trim();
  if (!n) throw new Error('Category name is required');
  const maxSort = db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM categories WHERE type = ?').get(type).m;
  db.prepare('INSERT INTO categories (name, type, parent_id, sort) VALUES (?, ?, ?, ?)')
    .run(n, type, parent_id, maxSort + 1);
  return listCategories(db);
}

export function updateCategory(db, { id, name, type, archived }) {
  const cur = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!cur) throw new Error('Category not found');
  db.prepare('UPDATE categories SET name = ?, type = ?, archived = ? WHERE id = ?')
    .run(name ?? cur.name, type ?? cur.type, archived != null ? (archived ? 1 : 0) : cur.archived, id);
  return listCategories(db);
}

function findOrCreateCategory(db, name, type, parentName = null) {
  const n = String(name || '').trim();
  if (!n) return null;
  let row = db.prepare('SELECT id FROM categories WHERE name = ? AND type = ?').get(n, type);
  if (row) return row.id;
  let parentId = null;
  if (parentName) {
    const p = db.prepare('SELECT id FROM categories WHERE name = ? AND type = ?').get(parentName, type);
    parentId = p ? p.id : null;
  }
  const maxSort = db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM categories WHERE type = ?').get(type).m;
  db.prepare('INSERT INTO categories (name, type, parent_id, sort) VALUES (?, ?, ?, ?)').run(n, type, parentId, maxSort + 1);
  return db.prepare('SELECT id FROM categories WHERE name = ? AND type = ?').get(n, type).id;
}

// Resolve a category by name; prefer exact (name,type) if type given.
function resolveCategoryByName(db, name, type = null) {
  if (!name) return null;
  if (type) {
    const r = db.prepare('SELECT id FROM categories WHERE name = ? AND type = ?').get(name, type);
    if (r) return r.id;
  }
  const r2 = db.prepare("SELECT id FROM categories WHERE name = ? ORDER BY CASE type WHEN 'expense' THEN 0 WHEN 'income' THEN 1 ELSE 2 END").get(name);
  return r2 ? r2.id : null;
}

// ============================== rules ==============================

export function listRules(db) {
  return db.prepare(`
    SELECT r.*, c.name AS category_name, c.type AS category_type
    FROM rules r LEFT JOIN categories c ON c.id = r.category_id
    ORDER BY r.priority, r.id
  `).all();
}

export function addRule(db, { match_type = 'contains', match_field = 'counterparty', pattern, category_id, priority = null }) {
  const p = String(pattern || '').trim();
  if (!p) throw new Error('Rule pattern is required');
  if (match_type === 'regex') new RegExp(p); // validate; throws on bad regex
  const pr = priority != null ? priority
    : db.prepare('SELECT COALESCE(MAX(priority), 0) + 1 AS p FROM rules').get().p;
  db.prepare('INSERT INTO rules (match_type, match_field, pattern, normalized_pattern, category_id, priority, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(match_type, match_field, p, normalizeText(p), category_id, pr, nowIso());
  const applied = applyRulesToUncategorized(db);
  return { rules: listRules(db), applied };
}

export function updateRule(db, { id, match_type, match_field, pattern, category_id, priority }) {
  const cur = db.prepare('SELECT * FROM rules WHERE id = ?').get(id);
  if (!cur) throw new Error('Rule not found');
  const p = pattern != null ? String(pattern).trim() : cur.pattern;
  const mt = match_type ?? cur.match_type;
  if (mt === 'regex') new RegExp(p);
  db.prepare('UPDATE rules SET match_type = ?, match_field = ?, pattern = ?, normalized_pattern = ?, category_id = ?, priority = ? WHERE id = ?')
    .run(mt, match_field ?? cur.match_field, p, normalizeText(p), category_id ?? cur.category_id, priority ?? cur.priority, id);
  const applied = applyRulesToUncategorized(db);
  return { rules: listRules(db), applied };
}

export function deleteRule(db, { id }) {
  db.prepare('DELETE FROM rules WHERE id = ?').run(id);
  return { rules: listRules(db) };
}

export function reorderRules(db, { ordered_ids }) {
  const run = db.transaction(() => {
    ordered_ids.forEach((id, i) => {
      db.prepare('UPDATE rules SET priority = ? WHERE id = ?').run(i + 1, id);
    });
  });
  run();
  return { rules: listRules(db) };
}

function ruleMatchesTxn(rule, txn) {
  const rawField = rule.match_field === 'description' ? txn.description
    : rule.match_field === 'counterparty_account' ? txn.counterparty_account
    : txn.counterparty;
  if (rawField == null || rawField === '') return false;
  if (rule.match_type === 'regex') {
    try { return new RegExp(rule.pattern, 'i').test(String(rawField)); }
    catch { return false; }
  }
  const norm = normalizeText(rawField);
  if (rule.match_type === 'equals') return norm === rule.normalized_pattern;
  return norm.includes(rule.normalized_pattern); // contains
}

// Apply rules (priority order, first match wins) to uncategorized transactions.
// If txnIds given, only those; else every uncategorized transaction.
export function applyRulesToUncategorized(db, txnIds = null) {
  const rules = db.prepare('SELECT * FROM rules ORDER BY priority, id').all();
  if (rules.length === 0) return 0;
  let txns;
  if (txnIds && txnIds.length > 0) {
    txns = [];
    for (const batch of chunked(txnIds)) {
      const placeholders = batch.map(() => '?').join(',');
      txns.push(...db.prepare(`SELECT * FROM transactions WHERE category_id IS NULL AND txn_id IN (${placeholders})`).all(...batch));
    }
  } else {
    txns = db.prepare('SELECT * FROM transactions WHERE category_id IS NULL').all();
  }
  let applied = 0;
  const upd = db.prepare('UPDATE transactions SET category_id = ? WHERE txn_id = ?');
  for (const txn of txns) {
    for (const rule of rules) {
      if (ruleMatchesTxn(rule, txn)) {
        upd.run(rule.category_id, txn.txn_id);
        applied++;
        break;
      }
    }
  }
  return applied;
}

// ============================== fingerprints ==============================

// Cross-device dedup key. Uses the stable account_key (owner_label+name hash)
// rather than the local numeric account id, so the same statement imported on
// two phones produces identical fingerprints.
function bankFingerprint(acctKey, row, seq) {
  if (row.bank_reference && String(row.bank_reference).trim() !== '') {
    return `ref:${acctKey}:${String(row.bank_reference).trim()}`;
  }
  return 'fp-' + stableHash(
    acctKey, row.booking_date, row.amount_cents,
    normalizeText(row.counterparty), normalizeText(row.description), seq,
  );
}

// ============================== CSV import (bank + sheet) ==============================

function cell(row, idx) {
  if (idx == null || idx < 0 || idx >= row.length) return '';
  return String(row[idx] ?? '').trim();
}

// Parse raw CSV text against a column mapping. Returns parsed rows with
// per-row errors; does not touch the DB.
export function parseWithMapping(text, mapping) {
  const m = mapping;
  const all = parseCsv(text, m.delimiter || ';');
  const header = m.has_header ? (all[0] || []) : null;
  const dataRows = m.has_header ? all.slice(1) : all;
  const rows = dataRows.map((raw, i) => {
    const out = { line: (m.has_header ? 2 : 1) + i, raw };
    const dateStr = cell(raw, m.col_date);
    out.booking_date = parseDateWithFormat(dateStr, m.date_format || 'DD/MM/YYYY');
    if (!out.booking_date) out.error = `Unparseable date "${dateStr}"`;
    if (m.col_sign_mode === 'debit_credit') {
      const debit = parseAmountToCents(cell(raw, m.col_debit), m.decimal_sep, m.thousands_sep);
      const credit = parseAmountToCents(cell(raw, m.col_credit), m.decimal_sep, m.thousands_sep);
      if (debit != null && debit !== 0) out.amount_cents = -Math.abs(debit);
      else if (credit != null) out.amount_cents = Math.abs(credit);
      else out.amount_cents = null;
    } else {
      out.amount_cents = parseAmountToCents(cell(raw, m.col_amount), m.decimal_sep, m.thousands_sep);
    }
    if (out.amount_cents == null && !out.error) out.error = 'Unparseable amount';
    out.counterparty = cell(raw, m.col_counterparty);
    out.description = cell(raw, m.col_description);
    out.counterparty_account = m.col_counterparty_account != null ? cell(raw, m.col_counterparty_account) || null : null;
    out.bank_reference = m.col_bank_reference != null ? cell(raw, m.col_bank_reference) || null : null;
    out.category_name = m.col_category != null ? cell(raw, m.col_category) || null : null;
    return out;
  });
  return { header, rows, first_line: (all[0] || []).join(m.delimiter || ';') };
}

export function previewImport(db, { text, mapping, limit = 10 }) {
  const { header, rows } = parseWithMapping(text, mapping);
  const preview = rows.slice(0, limit).map((r) => ({
    line: r.line,
    booking_date: r.booking_date,
    amount_cents: r.amount_cents,
    amount_display: r.amount_cents != null ? formatCents(r.amount_cents) : null,
    counterparty: r.counterparty,
    description: r.description,
    category_name: r.category_name,
    error: r.error || null,
  }));
  const columnCount = Math.max(
    header ? header.length : 0,
    ...rows.slice(0, 20).map((r) => r.raw.length),
    0,
  );
  return {
    header,
    preview,
    column_count: columnCount,
    total_rows: rows.length,
    error_rows: rows.filter((r) => r.error).length,
  };
}

// Assign each row a sequence number among identical (date, amount, payee,
// description) rows within this file, in file order — part of the fingerprint
// so legitimate same-day duplicates survive dedup while re-imports don't.
function assignSequences(rows) {
  const seen = new Map();
  for (const r of rows) {
    if (r.error) continue;
    const key = [r.booking_date, r.amount_cents, normalizeText(r.counterparty), normalizeText(r.description)].join('|');
    const n = seen.get(key) || 0;
    r.seq = n;
    seen.set(key, n + 1);
  }
}

export function importBank(db, { text, mapping, account_id, bank_label = null, profile_id = null }) {
  const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(account_id);
  if (!account) throw new Error('Pick an account before importing');
  const acctKey = accountKey(account.owner_label, account.name);
  const { rows, first_line } = parseWithMapping(text, mapping);
  assignSequences(rows);

  const deviceId = getMetaValue(db, 'device_id');
  let imported = 0; let duplicates = 0; let skipped = 0;
  const newIds = [];
  const run = db.transaction(() => {
    const exists = db.prepare('SELECT 1 FROM transactions WHERE fingerprint = ?');
    const ins = db.prepare(`
      INSERT INTO transactions (txn_id, device_id, account_id, booking_date, amount_cents,
        counterparty, description, counterparty_account, bank_reference, category_id,
        is_transfer, fingerprint, source, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'imported', ?)
    `);
    for (const r of rows) {
      if (r.error) { skipped++; continue; }
      const fp = bankFingerprint(acctKey, r, r.seq);
      if (exists.get(fp)) { duplicates++; continue; }
      let categoryId = null;
      if (r.category_name) {
        const type = r.amount_cents > 0 ? 'income' : 'expense';
        categoryId = resolveCategoryByName(db, r.category_name, type) ?? findOrCreateCategory(db, r.category_name, type);
      }
      const txnId = nextTxnId(db);
      ins.run(txnId, deviceId, account_id, r.booking_date, r.amount_cents,
        r.counterparty, r.description, r.counterparty_account, r.bank_reference,
        categoryId, fp, nowIso());
      newIds.push(txnId);
      imported++;
    }
    // seed rules from an old-sheet category column: payee -> category
    if (mapping.col_category != null) {
      seedRulesFromCategorizedRows(db, rows);
    }
  });
  run();

  const autoCategorized = applyRulesToUncategorized(db, newIds);
  const savedProfileId = saveOrUpdateProfile(db, { mapping, bank_label, profile_id, account_id, first_line });
  let uncategorized = 0;
  for (const batch of chunked(newIds)) {
    uncategorized += db.prepare(`SELECT COUNT(*) AS c FROM transactions WHERE category_id IS NULL AND txn_id IN (${batch.map(() => '?').join(',')})`).get(...batch).c;
  }
  return { imported, duplicates, skipped, auto_categorized: autoCategorized, uncategorized, profile_id: savedProfileId };
}

function seedRulesFromCategorizedRows(db, rows) {
  const seen = new Set();
  for (const r of rows) {
    if (r.error || !r.category_name || !r.counterparty) continue;
    const norm = normalizeText(r.counterparty);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    const existing = db.prepare('SELECT 1 FROM rules WHERE match_field = ? AND normalized_pattern = ?').get('counterparty', norm);
    if (existing) continue;
    const type = r.amount_cents > 0 ? 'income' : 'expense';
    const catId = resolveCategoryByName(db, r.category_name, type) ?? findOrCreateCategory(db, r.category_name, type);
    if (!catId) continue;
    const pr = db.prepare('SELECT COALESCE(MAX(priority), 0) + 1 AS p FROM rules').get().p;
    db.prepare('INSERT INTO rules (match_type, match_field, pattern, normalized_pattern, category_id, priority, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('contains', 'counterparty', norm, norm, catId, pr, nowIso());
  }
}

// ============================== import profiles ==============================

export function listProfiles(db) {
  return db.prepare('SELECT * FROM import_profiles ORDER BY created_at DESC').all();
}

export function deleteProfile(db, { id }) {
  db.prepare('DELETE FROM import_profiles WHERE id = ?').run(id);
  return listProfiles(db);
}

function saveOrUpdateProfile(db, { mapping, bank_label, profile_id, account_id, first_line }) {
  const m = mapping;
  const cols = [m.delimiter || ';', m.decimal_sep || ',', m.thousands_sep ?? '.',
    m.date_format || 'DD/MM/YYYY', m.encoding || 'utf-8', m.has_header ? 1 : 0,
    m.col_date ?? null, m.col_amount ?? null, m.col_debit ?? null, m.col_credit ?? null,
    m.col_sign_mode || 'signed', m.col_counterparty ?? null, m.col_description ?? null,
    m.col_counterparty_account ?? null, m.col_bank_reference ?? null,
    account_id ?? null, first_line || null];
  if (profile_id) {
    db.prepare(`
      UPDATE import_profiles SET delimiter=?, decimal_sep=?, thousands_sep=?, date_format=?,
        encoding=?, has_header=?, col_date=?, col_amount=?, col_debit=?, col_credit=?,
        col_sign_mode=?, col_counterparty=?, col_description=?, col_counterparty_account=?,
        col_bank_reference=?, account_id_default=?, header_signature=? WHERE id=?
    `).run(...cols, profile_id);
    return profile_id;
  }
  const label = String(bank_label || '').trim() || 'Unnamed bank';
  db.prepare(`
    INSERT INTO import_profiles (bank_label, delimiter, decimal_sep, thousands_sep, date_format,
      encoding, has_header, col_date, col_amount, col_debit, col_credit, col_sign_mode,
      col_counterparty, col_description, col_counterparty_account, col_bank_reference,
      account_id_default, header_signature, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(label, ...cols.slice(0, 16), first_line || null, nowIso());
  return db.prepare('SELECT id FROM import_profiles ORDER BY id DESC LIMIT 1').get().id;
}

// Offer the matching saved profile for a freshly opened file (by header line).
export function matchProfile(db, { first_line }) {
  if (!first_line) return null;
  const row = db.prepare('SELECT * FROM import_profiles WHERE header_signature = ? ORDER BY created_at DESC LIMIT 1').get(first_line);
  return row || null;
}

// ============================== transactions / register ==============================

export function queryTransactions(db, filters = {}) {
  const where = [];
  const params = [];
  if (filters.account_id) { where.push('t.account_id = ?'); params.push(filters.account_id); }
  if (filters.owner_label) { where.push('a.owner_label = ?'); params.push(filters.owner_label); }
  if (filters.category_id === 'none') { where.push('t.category_id IS NULL'); }
  else if (filters.category_id) { where.push('t.category_id = ?'); params.push(filters.category_id); }
  if (filters.month) { where.push("substr(t.booking_date, 1, 7) = ?"); params.push(filters.month); }
  if (filters.date_from) { where.push('t.booking_date >= ?'); params.push(filters.date_from); }
  if (filters.date_to) { where.push('t.booking_date <= ?'); params.push(filters.date_to); }
  if (filters.search) {
    where.push('(LOWER(t.counterparty) LIKE ? OR LOWER(t.description) LIKE ?)');
    const term = '%' + String(filters.search).toLowerCase() + '%';
    params.push(term, term);
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const limit = filters.limit ?? 500;
  const offset = filters.offset ?? 0;
  const rows = db.prepare(`
    SELECT t.*, a.name AS account_name, a.owner_label,
           c.name AS category_name, c.type AS category_type
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    LEFT JOIN categories c ON c.id = t.category_id
    ${whereSql}
    ORDER BY t.booking_date DESC, t.id DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  const total = db.prepare(`
    SELECT COUNT(*) AS c FROM transactions t JOIN accounts a ON a.id = t.account_id ${whereSql}
  `).get(...params).c;
  attachGroceryMatches(db, rows);
  return { rows, total };
}

export function setTxnCategory(db, { txn_ids, category_id, create_rule = null }) {
  const run = db.transaction(() => {
    const upd = db.prepare('UPDATE transactions SET category_id = ? WHERE txn_id = ?');
    for (const id of txn_ids) upd.run(category_id, id);
    if (create_rule && create_rule.pattern) {
      const norm = normalizeText(create_rule.pattern);
      const existing = db.prepare('SELECT id FROM rules WHERE match_field = ? AND normalized_pattern = ?')
        .get(create_rule.match_field || 'counterparty', norm);
      if (!existing) {
        const pr = db.prepare('SELECT COALESCE(MAX(priority), 0) + 1 AS p FROM rules').get().p;
        db.prepare('INSERT INTO rules (match_type, match_field, pattern, normalized_pattern, category_id, priority, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(create_rule.match_type || 'contains', create_rule.match_field || 'counterparty', norm, norm, category_id, pr, nowIso());
      }
    }
  });
  run();
  const applied = create_rule ? applyRulesToUncategorized(db) : 0;
  return { updated: txn_ids.length, rule_applied_to: applied };
}

export function addManualTransaction(db, { account_id, booking_date, amount_cents, counterparty = '', description = '', category_id = null }) {
  if (!account_id) throw new Error('Account is required');
  if (!booking_date || !/^\d{4}-\d{2}-\d{2}$/.test(booking_date)) throw new Error('Date must be YYYY-MM-DD');
  if (!Number.isInteger(amount_cents) || amount_cents === 0) throw new Error('Amount must be a non-zero integer of cents');
  const deviceId = getMetaValue(db, 'device_id');
  const txnId = nextTxnId(db);
  const fp = 'man:' + txnId;
  db.prepare(`
    INSERT INTO transactions (txn_id, device_id, account_id, booking_date, amount_cents,
      counterparty, description, category_id, is_transfer, fingerprint, source, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'manual', ?)
  `).run(txnId, deviceId, account_id, booking_date, amount_cents,
    String(counterparty).trim(), String(description).trim(), category_id, fp, nowIso());
  if (category_id == null) applyRulesToUncategorized(db, [txnId]);
  return db.prepare('SELECT * FROM transactions WHERE txn_id = ?').get(txnId);
}

export function markTransfer(db, { txn_ids }) {
  if (!txn_ids || txn_ids.length < 1) throw new Error('Select the transactions to mark');
  const group = 'tg-' + stableHash(txn_ids.slice().sort().join(','), nowIso());
  const transferCat = db.prepare("SELECT id FROM categories WHERE type = 'transfer' ORDER BY sort LIMIT 1").get();
  const run = db.transaction(() => {
    const upd = db.prepare('UPDATE transactions SET is_transfer = 1, transfer_group = ?, category_id = ? WHERE txn_id = ?');
    for (const id of txn_ids) upd.run(group, transferCat ? transferCat.id : null, id);
  });
  run();
  return { transfer_group: group, updated: txn_ids.length };
}

export function unmarkTransfer(db, { txn_ids }) {
  // Also clear the "Internal transfer" category that markTransfer assigned —
  // otherwise the row would re-enter the totals under a transfer category.
  const run = db.transaction(() => {
    const upd = db.prepare('UPDATE transactions SET is_transfer = 0, transfer_group = NULL, category_id = NULL WHERE txn_id = ?');
    for (const id of txn_ids) upd.run(id);
  });
  run();
  applyRulesToUncategorized(db, txn_ids);
  return { updated: txn_ids.length };
}

// ============================== monthly overview ==============================

export function monthlyOverview(db, { month, account_id = null, owner_label = null } = {}) {
  const months = db.prepare(`
    SELECT DISTINCT substr(booking_date, 1, 7) AS m FROM transactions ORDER BY m DESC
  `).all().map((r) => r.m);
  const m = month || months[0] || todayIso().slice(0, 7);

  const where = ["substr(t.booking_date, 1, 7) = ?"];
  const params = [m];
  if (account_id) { where.push('t.account_id = ?'); params.push(account_id); }
  if (owner_label) { where.push('a.owner_label = ?'); params.push(owner_label); }
  const base = `FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE ${where.join(' AND ')}`;

  const totals = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN t.amount_cents > 0 AND t.is_transfer = 0 THEN t.amount_cents ELSE 0 END), 0) AS income,
      COALESCE(SUM(CASE WHEN t.amount_cents < 0 AND t.is_transfer = 0 THEN t.amount_cents ELSE 0 END), 0) AS expense,
      COALESCE(SUM(CASE WHEN t.is_transfer = 0 THEN t.amount_cents ELSE 0 END), 0) AS net,
      SUM(CASE WHEN t.category_id IS NULL THEN 1 ELSE 0 END) AS uncategorized
    ${base}
  `).get(...params);

  const byCategory = db.prepare(`
    SELECT t.category_id, c.name AS category_name, c.type AS category_type,
           SUM(t.amount_cents) AS total_cents, COUNT(*) AS txn_count
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    LEFT JOIN categories c ON c.id = t.category_id
    WHERE ${where.join(' AND ')} AND t.is_transfer = 0
    GROUP BY t.category_id
  `).all(...params);

  const expense_breakdown = byCategory
    .filter((r) => r.total_cents < 0)
    .sort((x, y) => x.total_cents - y.total_cents)
    .map((r) => ({ ...r, category_name: r.category_id == null ? null : r.category_name }));
  const income_breakdown = byCategory
    .filter((r) => r.total_cents > 0)
    .sort((x, y) => y.total_cents - x.total_cents);

  // targets: month-specific row wins over the every-month (NULL) default
  const targets = db.prepare(`
    SELECT t.category_id, c.name AS category_name, t.amount_cents, t.month
    FROM targets t JOIN categories c ON c.id = t.category_id
    WHERE t.month IS NULL OR t.month = ?
  `).all(m);
  const targetByCat = new Map();
  for (const t of targets) {
    const cur = targetByCat.get(t.category_id);
    if (!cur || (cur.month == null && t.month != null)) targetByCat.set(t.category_id, t);
  }
  const spentByCat = new Map(byCategory.map((r) => [r.category_id, r.total_cents]));
  const target_status = Array.from(targetByCat.values()).map((t) => {
    const spent = Math.abs(Math.min(0, spentByCat.get(t.category_id) || 0));
    return {
      category_id: t.category_id,
      category_name: t.category_name,
      target_cents: t.amount_cents,
      actual_cents: spent,
      over_cents: spent - t.amount_cents,
    };
  });

  return {
    month: m,
    months,
    income_cents: totals.income,
    expense_cents: totals.expense,
    net_cents: totals.net,
    uncategorized: totals.uncategorized || 0,
    expense_breakdown,
    income_breakdown,
    target_status,
  };
}

// ============================== targets ==============================

export function listTargets(db) {
  return db.prepare(`
    SELECT t.*, c.name AS category_name FROM targets t
    JOIN categories c ON c.id = t.category_id ORDER BY c.name, t.month
  `).all();
}

export function setTarget(db, { category_id, month = null, amount_cents }) {
  const existing = month == null
    ? db.prepare('SELECT id FROM targets WHERE category_id = ? AND month IS NULL').get(category_id)
    : db.prepare('SELECT id FROM targets WHERE category_id = ? AND month = ?').get(category_id, month);
  if (existing) db.prepare('UPDATE targets SET amount_cents = ? WHERE id = ?').run(amount_cents, existing.id);
  else db.prepare('INSERT INTO targets (category_id, month, amount_cents) VALUES (?, ?, ?)').run(category_id, month, amount_cents);
  return listTargets(db);
}

export function deleteTarget(db, { id }) {
  db.prepare('DELETE FROM targets WHERE id = ?').run(id);
  return listTargets(db);
}

// ============================== Restock reconciliation ==============================

// Import Restock's frozen "restock_purchases" export. Accepts the JSON export
// (array or {purchases:[...]}) or a CSV with a header row.
export function importRestock(db, { text }) {
  const items = parseRestockExport(text);
  let imported = 0; let duplicates = 0;
  const run = db.transaction(() => {
    const ins = db.prepare(`
      INSERT OR IGNORE INTO ext_grocery (purchase_key, date, item_name, item_category, qty, unit, price_cents, store, device)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const it of items) {
      const key = it.purchase_key || ('rp-' + stableHash(it.date, it.item_name, it.store, it.qty, it.price_cents, it.device));
      const r = ins.run(key, it.date, it.item_name, it.item_category, it.qty, it.unit, it.price_cents, it.store, it.device);
      if (r.changes > 0) imported++; else duplicates++;
    }
  });
  run();
  return { imported, duplicates, total_rows: items.length };
}

function parseRestockExport(text) {
  const src = String(text).trim();
  let raw = null;
  if (src.startsWith('{') || src.startsWith('[')) {
    const j = JSON.parse(src);
    raw = Array.isArray(j) ? j : (j.purchases || j.restock_purchases || []);
    return raw.map(normalizeRestockItem);
  }
  // CSV with header
  const rows = parseCsv(src, src.split('\n')[0].includes(';') ? ';' : ',');
  if (rows.length < 2) throw new Error('Restock export is empty or has no header row');
  const header = rows[0].map((h) => normalizeText(h).replace(/\s/g, '_'));
  const col = (names) => header.findIndex((h) => names.includes(h));
  const ci = {
    key: col(['purchase_key', 'key']),
    date: col(['date', 'purchase_date']),
    item: col(['item_name', 'item', 'name']),
    cat: col(['item_category', 'category']),
    qty: col(['qty', 'quantity']),
    unit: col(['unit']),
    price: col(['price_cents', 'price']),
    store: col(['store', 'shop']),
    device: col(['device']),
  };
  if (ci.date < 0 || ci.item < 0 || ci.store < 0 || ci.price < 0) {
    throw new Error('Restock CSV needs at least date, item, store and price columns');
  }
  return rows.slice(1).map((r) => normalizeRestockItem({
    purchase_key: ci.key >= 0 ? r[ci.key] : null,
    date: r[ci.date],
    item_name: r[ci.item],
    item_category: ci.cat >= 0 ? r[ci.cat] : null,
    qty: ci.qty >= 0 ? r[ci.qty] : null,
    unit: ci.unit >= 0 ? r[ci.unit] : null,
    [header[ci.price] === 'price_cents' ? 'price_cents' : 'price']: r[ci.price],
    store: r[ci.store],
    device: ci.device >= 0 ? r[ci.device] : null,
  }));
}

function normalizeRestockItem(it) {
  let priceCents;
  if (it.price_cents != null && it.price_cents !== '') {
    priceCents = parseInt(it.price_cents, 10);
  } else if (typeof it.price === 'number') {
    priceCents = Math.round(it.price * 100);
  } else {
    priceCents = parseAmountToCents(String(it.price ?? ''), '.', ',') ?? parseAmountToCents(String(it.price ?? ''), ',', '.');
  }
  if (priceCents == null || Number.isNaN(priceCents)) throw new Error(`Bad price on Restock item "${it.item_name}"`);
  const date = String(it.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Restock dates must be YYYY-MM-DD (got "${it.date}")`);
  return {
    purchase_key: it.purchase_key || null,
    date,
    item_name: String(it.item_name || it.item || '').trim(),
    item_category: it.item_category ? String(it.item_category).trim() : null,
    qty: it.qty != null && it.qty !== '' ? Number(it.qty) : null,
    unit: it.unit ? String(it.unit).trim() : null,
    price_cents: priceCents,
    store: String(it.store || '').trim(),
    device: it.device ? String(it.device).trim() : null,
  };
}

// Attach basket matches to Groceries transactions: store alias contained in
// the payee, amounts within tolerance, dates within the window. The bank
// transaction stays the single source of truth for money — this only enriches.
function attachGroceryMatches(db, txns) {
  const grocery = txns.filter((t) => t.category_name && normalizeText(t.category_name) === 'groceries' && t.amount_cents < 0);
  if (grocery.length === 0) return;
  const baskets = db.prepare(`
    SELECT store, date, SUM(price_cents) AS total_cents, COUNT(*) AS item_count
    FROM ext_grocery GROUP BY store, date
  `).all();
  if (baskets.length === 0) return;
  for (const t of grocery) {
    const payee = normalizeText(t.counterparty);
    let best = null;
    for (const b of baskets) {
      const store = normalizeText(b.store);
      if (!store || !payee.includes(store)) continue;
      const amountDiff = Math.abs(b.total_cents - Math.abs(t.amount_cents));
      if (amountDiff > RECONCILE_AMOUNT_TOLERANCE_CENTS) continue;
      const dateDiff = Math.abs(isoDayDiff(b.date, t.booking_date));
      if (dateDiff > RECONCILE_DATE_WINDOW_DAYS) continue;
      if (!best || amountDiff < best.amountDiff || (amountDiff === best.amountDiff && dateDiff < best.dateDiff)) {
        best = { store: b.store, date: b.date, total_cents: b.total_cents, item_count: b.item_count, amountDiff, dateDiff };
      }
    }
    if (best) {
      t.grocery_match = { store: best.store, date: best.date, total_cents: best.total_cents, item_count: best.item_count };
    }
  }
}

export function getGroceryBasket(db, { store, date }) {
  return db.prepare(`
    SELECT item_name, item_category, qty, unit, price_cents
    FROM ext_grocery WHERE store = ? AND date = ? ORDER BY price_cents DESC
  `).all(store, date);
}

// ============================== two-phone sync ==============================

export function buildSyncBundle(db) {
  const deviceId = getMetaValue(db, 'device_id');
  const deviceName = getMetaValue(db, 'device_name') || 'Unnamed device';
  const counter = parseInt(getMetaValue(db, 'bundle_counter') || '0', 10) + 1;
  setMetaValue(db, 'bundle_counter', String(counter));

  const since = isoAddDays(todayIso(), -SYNC_WINDOW_DAYS);
  const txns = db.prepare(`
    SELECT t.*, a.name AS account_name, a.owner_label AS account_owner,
           c.name AS category_name, c.type AS category_type
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.booking_date >= ?
    ORDER BY t.booking_date, t.id
  `).all(since);

  const accountIds = [...new Set(txns.map((t) => t.account_id))];
  const accounts = accountIds.map((id) => {
    const a = db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
    return { account_key: accountKey(a.owner_label, a.name), name: a.name, owner_label: a.owner_label, kind: a.kind };
  });

  const categories = db.prepare(`
    SELECT c.name, c.type, p.name AS parent_name FROM categories c
    LEFT JOIN categories p ON p.id = c.parent_id WHERE c.archived = 0
  `).all().map((c) => ({ name: c.name, type: c.type, parent_name: c.parent_name || null }));

  const rules = db.prepare(`
    SELECT r.match_type, r.match_field, r.pattern, r.priority,
           c.name AS category_name, c.type AS category_type
    FROM rules r JOIN categories c ON c.id = r.category_id ORDER BY r.priority, r.id
  `).all();

  const payload = {
    v: SYNC_BUNDLE_VERSION,
    bundle_id: `${deviceId}-${counter}`,
    from: { id: deviceId, name: deviceName },
    sent_at: nowIso(),
    accounts,
    categories,
    rules,
    transactions: txns.map((t) => ({
      txn_id: t.txn_id,
      account_key: accountKey(t.account_owner, t.account_name),
      booking_date: t.booking_date,
      amount_cents: t.amount_cents,
      counterparty: t.counterparty,
      description: t.description,
      counterparty_account: t.counterparty_account,
      bank_reference: t.bank_reference,
      category_name: t.category_name || null,
      category_type: t.category_type || null,
      tag: t.tag,
      is_transfer: t.is_transfer,
      transfer_group: t.transfer_group,
      fingerprint: t.fingerprint,
    })),
  };

  const machine = SYNC_PREFIX + encodeBase64Url(JSON.stringify(payload));
  const summary = `Ledger sync (from ${deviceName}): ${txns.length} transactions, ${categories.length} categories`;
  return { text: `${summary}\n${machine}`, summary, machine, bundle_id: payload.bundle_id, txn_count: txns.length };
}

export function parseSyncBundle(text) {
  const m = /LDGR1:([A-Za-z0-9_-]+)/.exec(String(text || ''));
  if (!m) throw new Error('No Ledger sync bundle found in that text (looking for an LDGR1: token)');
  let payload;
  try {
    payload = JSON.parse(decodeBase64Url(m[1]));
  } catch {
    throw new Error('The LDGR1 token is damaged and could not be decoded');
  }
  if (payload.v !== SYNC_BUNDLE_VERSION) throw new Error(`Unsupported bundle version ${payload.v}`);
  return payload;
}

export function previewSyncBundle(db, { text }) {
  const p = parseSyncBundle(text);
  const known = !!db.prepare('SELECT 1 FROM sync_log WHERE bundle_id = ?').get(p.bundle_id);
  let newTxns = 0; let present = 0;
  const fpExists = db.prepare('SELECT 1 FROM transactions WHERE fingerprint = ?');
  const idExists = db.prepare('SELECT 1 FROM transactions WHERE txn_id = ?');
  for (const t of p.transactions || []) {
    if (fpExists.get(t.fingerprint) || idExists.get(t.txn_id)) present++;
    else newTxns++;
  }
  return {
    bundle_id: p.bundle_id,
    from_name: p.from?.name || 'unknown device',
    from_id: p.from?.id,
    sent_at: p.sent_at,
    known_bundle: known,
    new_transactions: newTxns,
    present_transactions: present,
    categories: (p.categories || []).length,
    rules: (p.rules || []).length,
    accounts: (p.accounts || []).length,
  };
}

export function applySyncBundle(db, { text }) {
  const p = parseSyncBundle(text);
  const known = !!db.prepare('SELECT 1 FROM sync_log WHERE bundle_id = ?').get(p.bundle_id);
  const result = { bundle_id: p.bundle_id, from_name: p.from?.name || 'unknown device', already_known: known, new_transactions: 0, present_transactions: 0, category_updates: 0, new_categories: 0, new_rules: 0, new_accounts: 0 };
  if (known) return result;

  const run = db.transaction(() => {
    // accounts by account_key
    const localAccounts = listAccounts(db);
    const byKey = new Map(localAccounts.map((a) => [a.account_key, a.id]));
    for (const acc of p.accounts || []) {
      if (!byKey.has(acc.account_key)) {
        db.prepare('INSERT INTO accounts (name, owner_label, kind, currency, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(acc.name, acc.owner_label || '', acc.kind || 'checking', 'EUR', nowIso());
        const created = db.prepare('SELECT id FROM accounts ORDER BY id DESC LIMIT 1').get();
        byKey.set(acc.account_key, created.id);
        result.new_accounts++;
      }
    }
    // categories by (name, type)
    for (const cat of p.categories || []) {
      const existing = db.prepare('SELECT id FROM categories WHERE name = ? AND type = ?').get(cat.name, cat.type);
      if (!existing) {
        findOrCreateCategory(db, cat.name, cat.type, cat.parent_name);
        result.new_categories++;
      }
    }
    // rules by tuple
    for (const r of p.rules || []) {
      const catId = resolveCategoryByName(db, r.category_name, r.category_type);
      if (!catId) continue;
      const existing = db.prepare('SELECT id FROM rules WHERE match_type = ? AND match_field = ? AND pattern = ? AND category_id = ?')
        .get(r.match_type, r.match_field, r.pattern, catId);
      if (!existing) {
        db.prepare('INSERT INTO rules (match_type, match_field, pattern, normalized_pattern, category_id, priority, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(r.match_type, r.match_field, r.pattern, normalizeText(r.pattern), catId, r.priority ?? 0, nowIso());
        result.new_rules++;
      }
    }
    // transactions: dedup by fingerprint AND txn_id; category conflicts ->
    // last import wins for the category field only (documented v1 rule)
    const fpLookup = db.prepare('SELECT txn_id, category_id FROM transactions WHERE fingerprint = ?');
    const idLookup = db.prepare('SELECT txn_id, category_id FROM transactions WHERE txn_id = ?');
    const ins = db.prepare(`
      INSERT OR IGNORE INTO transactions (txn_id, device_id, account_id, booking_date, amount_cents,
        counterparty, description, counterparty_account, bank_reference, category_id, tag,
        is_transfer, transfer_group, fingerprint, source, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced', ?)
    `);
    const updCat = db.prepare('UPDATE transactions SET category_id = ? WHERE txn_id = ?');
    const newIds = [];
    for (const t of p.transactions || []) {
      const catId = t.category_name ? resolveCategoryByName(db, t.category_name, t.category_type) : null;
      const existing = fpLookup.get(t.fingerprint) || idLookup.get(t.txn_id);
      if (existing) {
        result.present_transactions++;
        if (catId != null && existing.category_id !== catId) {
          updCat.run(catId, existing.txn_id);
          result.category_updates++;
        }
        continue;
      }
      const accountId = byKey.get(t.account_key);
      if (!accountId) continue; // bundle malformed: txn references no shipped account
      const originDevice = String(t.txn_id).split('-')[0] || 'unknown';
      const r = ins.run(t.txn_id, originDevice, accountId, t.booking_date, t.amount_cents,
        t.counterparty || '', t.description || '', t.counterparty_account, t.bank_reference,
        catId, t.tag, t.is_transfer ? 1 : 0, t.transfer_group, t.fingerprint, nowIso());
      if (r.changes > 0) { result.new_transactions++; newIds.push(t.txn_id); }
      else result.present_transactions++;
    }
    db.prepare('INSERT OR IGNORE INTO sync_log (bundle_id, from_device, from_name, received_at) VALUES (?, ?, ?, ?)')
      .run(p.bundle_id, p.from?.id || 'unknown', p.from?.name || null, nowIso());
    if (p.from?.id) {
      db.prepare('INSERT INTO peers (device_id, name, last_exchange_at) VALUES (?, ?, ?) ON CONFLICT(device_id) DO UPDATE SET name = excluded.name, last_exchange_at = excluded.last_exchange_at')
        .run(p.from.id, p.from?.name || null, nowIso());
    }
    if (newIds.length > 0) applyRulesToUncategorized(db, newIds);
  });
  run();
  return result;
}

// ============================== backup / export ==============================

const BACKUP_TABLES = ['meta', 'accounts', 'import_profiles', 'categories',
  'transactions', 'rules', 'targets', 'ext_grocery', 'sync_log', 'peers'];

export function exportBackup(db) {
  const data = {};
  for (const t of BACKUP_TABLES) {
    data[t] = db.prepare(`SELECT * FROM ${t}`).all();
  }
  return {
    format: 'ledger-backup',
    version: BACKUP_FORMAT_VERSION,
    schema_version: SCHEMA_VERSION,
    exported_at: nowIso(),
    data,
  };
}

export function importBackup(db, { backup }) {
  const b = typeof backup === 'string' ? JSON.parse(backup) : backup;
  if (!b || b.format !== 'ledger-backup') throw new Error('Not a Ledger backup file');
  if (b.version !== BACKUP_FORMAT_VERSION) throw new Error(`Unsupported backup version ${b.version}`);
  // keep this device's identity; everything else is replaced
  const localDeviceId = getMetaValue(db, 'device_id');
  const localDeviceName = getMetaValue(db, 'device_name');
  const localCounter = parseInt(getMetaValue(db, 'txn_counter') || '0', 10);

  const run = db.transaction(() => {
    for (const t of BACKUP_TABLES) db.exec(`DELETE FROM ${t}`);
    for (const t of BACKUP_TABLES) {
      const rows = b.data[t] || [];
      if (rows.length === 0) continue;
      // Column names come from the backup file: accept only real columns of
      // this table (never interpolate untrusted names into SQL), and ignore
      // extras so backups from a newer schema still restore what they can.
      const allowed = new Set(db.pragma(`table_info(${t})`).map((c) => c.name));
      const cols = Object.keys(rows[0]).filter((c) => allowed.has(c));
      if (cols.length === 0) throw new Error(`Backup table "${t}" has no recognizable columns`);
      const ins = db.prepare(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
      for (const row of rows) ins.run(...cols.map((c) => row[c]));
    }
    setMetaValue(db, 'device_id', localDeviceId);
    if (localDeviceName != null) setMetaValue(db, 'device_name', localDeviceName);
    const backupCounter = parseInt(getMetaValue(db, 'txn_counter') || '0', 10);
    setMetaValue(db, 'txn_counter', String(Math.max(localCounter, backupCounter)));
    setMetaValue(db, 'schema_version', String(SCHEMA_VERSION));
  });
  run();
  const counts = {};
  for (const t of BACKUP_TABLES) counts[t] = db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c;
  return { ok: true, counts };
}

// CSV export of the register with the current filters applied.
export function exportRegisterCsv(db, filters = {}) {
  const { rows } = queryTransactions(db, { ...filters, limit: 1000000, offset: 0 });
  // Spreadsheet formula-injection guard: a payee like "=HYPERLINK(...)" must
  // open in Excel/Sheets as text, not execute. Applied to text fields only.
  const text = (v) => {
    const s = v == null ? '' : String(v);
    return /^[=@+\t\r]/.test(s) ? `'${s}` : s;
  };
  const header = ['Date', 'Account', 'Owner', 'Counterparty', 'Description', 'Amount (EUR)', 'Category', 'Tag', 'Transfer'];
  const body = rows.map((t) => [
    t.booking_date, text(t.account_name), text(t.owner_label), text(t.counterparty), text(t.description),
    formatCents(t.amount_cents, { withSymbol: false }), text(t.category_name || ''), text(t.tag || ''),
    t.is_transfer ? 'yes' : '',
  ]);
  return { csv: toCsv([header, ...body], ';'), row_count: rows.length };
}

// ============================== API surface ==============================

// Everything the UI can call, by name. Both builds route through this table:
// the server exposes it as a single RPC endpoint, the standalone build calls
// it directly on the in-browser engine. Never two implementations.
export function createApi(db) {
  const methods = {
    getBootstrap: () => getBootstrap(db),
    setDeviceName: (a) => setDeviceName(db, a),
    resetAll: () => resetAll(db),
    listPeers: () => listPeers(db),

    listAccounts: () => listAccounts(db),
    addAccount: (a) => addAccount(db, a),
    updateAccount: (a) => updateAccount(db, a),
    deleteAccount: (a) => deleteAccount(db, a),

    listCategories: () => listCategories(db),
    addCategory: (a) => addCategory(db, a),
    updateCategory: (a) => updateCategory(db, a),

    listRules: () => listRules(db),
    addRule: (a) => addRule(db, a),
    updateRule: (a) => updateRule(db, a),
    deleteRule: (a) => deleteRule(db, a),
    reorderRules: (a) => reorderRules(db, a),

    previewImport: (a) => previewImport(db, a),
    importBank: (a) => importBank(db, a),
    listProfiles: () => listProfiles(db),
    deleteProfile: (a) => deleteProfile(db, a),
    matchProfile: (a) => matchProfile(db, a),

    queryTransactions: (a) => queryTransactions(db, a),
    setTxnCategory: (a) => setTxnCategory(db, a),
    addManualTransaction: (a) => addManualTransaction(db, a),
    markTransfer: (a) => markTransfer(db, a),
    unmarkTransfer: (a) => unmarkTransfer(db, a),

    monthlyOverview: (a) => monthlyOverview(db, a),

    listTargets: () => listTargets(db),
    setTarget: (a) => setTarget(db, a),
    deleteTarget: (a) => deleteTarget(db, a),

    importRestock: (a) => importRestock(db, a),
    getGroceryBasket: (a) => getGroceryBasket(db, a),

    buildSyncBundle: () => buildSyncBundle(db),
    previewSyncBundle: (a) => previewSyncBundle(db, a),
    applySyncBundle: (a) => applySyncBundle(db, a),

    exportBackup: () => exportBackup(db),
    importBackup: (a) => importBackup(db, a),
    exportRegisterCsv: (a) => exportRegisterCsv(db, a),
  };
  return {
    call(method, args) {
      // hasOwn guard: "constructor" etc. must not resolve via the prototype
      if (typeof method !== 'string' || !Object.hasOwn(methods, method)) {
        throw new Error(`Unknown API method: ${method}`);
      }
      return methods[method](args ?? {});
    },
    methods,
  };
}
