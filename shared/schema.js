// SQL schema, migrations, and seed data. Runs identically over better-sqlite3
// (server build) and the sql.js shim (standalone build). All queries here and
// in logic.js use positional (?) parameters only, so the shim stays thin.

import { SCHEMA_VERSION } from './constants.js';
import { randomDeviceId } from './util.js';

// Each migration bumps schema_version by one. Future upgrades append here.
const MIGRATIONS = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT
      );
      CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        owner_label TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'checking' CHECK (kind IN ('checking','savings','joint','cash')),
        currency TEXT NOT NULL DEFAULT 'EUR',
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS import_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bank_label TEXT NOT NULL,
        delimiter TEXT NOT NULL DEFAULT ';',
        decimal_sep TEXT NOT NULL DEFAULT ',',
        thousands_sep TEXT NOT NULL DEFAULT '.',
        date_format TEXT NOT NULL DEFAULT 'DD/MM/YYYY',
        encoding TEXT NOT NULL DEFAULT 'utf-8',
        has_header INTEGER NOT NULL DEFAULT 1,
        col_date INTEGER,
        col_amount INTEGER,
        col_debit INTEGER,
        col_credit INTEGER,
        col_sign_mode TEXT NOT NULL DEFAULT 'signed' CHECK (col_sign_mode IN ('signed','debit_credit')),
        col_counterparty INTEGER,
        col_description INTEGER,
        col_counterparty_account INTEGER,
        col_bank_reference INTEGER,
        account_id_default INTEGER,
        header_signature TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('income','expense','transfer')),
        parent_id INTEGER,
        sort INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_name_type ON categories(name, type);
      CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        txn_id TEXT NOT NULL UNIQUE,
        device_id TEXT NOT NULL,
        account_id INTEGER NOT NULL,
        booking_date TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        counterparty TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        counterparty_account TEXT,
        bank_reference TEXT,
        category_id INTEGER,
        tag TEXT,
        is_transfer INTEGER NOT NULL DEFAULT 0,
        transfer_group TEXT,
        fingerprint TEXT NOT NULL UNIQUE,
        source TEXT NOT NULL DEFAULT 'imported' CHECK (source IN ('imported','manual','synced')),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_txn_date ON transactions(booking_date);
      CREATE INDEX IF NOT EXISTS idx_txn_account ON transactions(account_id, booking_date);
      CREATE INDEX IF NOT EXISTS idx_txn_category ON transactions(category_id);
      CREATE TABLE IF NOT EXISTS rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_type TEXT NOT NULL DEFAULT 'contains' CHECK (match_type IN ('contains','equals','regex')),
        match_field TEXT NOT NULL DEFAULT 'counterparty' CHECK (match_field IN ('counterparty','description','counterparty_account')),
        pattern TEXT NOT NULL,
        normalized_pattern TEXT NOT NULL,
        category_id INTEGER NOT NULL,
        priority INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS targets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category_id INTEGER NOT NULL,
        month TEXT,
        amount_cents INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ext_grocery (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        purchase_key TEXT NOT NULL UNIQUE,
        date TEXT NOT NULL,
        item_name TEXT NOT NULL,
        item_category TEXT,
        qty REAL,
        unit TEXT,
        price_cents INTEGER NOT NULL,
        store TEXT NOT NULL,
        device TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_grocery_store_date ON ext_grocery(store, date);
      CREATE TABLE IF NOT EXISTS sync_log (
        bundle_id TEXT PRIMARY KEY,
        from_device TEXT NOT NULL,
        from_name TEXT,
        received_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS peers (
        device_id TEXT PRIMARY KEY,
        name TEXT,
        last_exchange_at TEXT
      );
    `,
  },
];

// Seed data exactly per spec: categories + example rules. NO accounts, NO
// transactions — the register must start from real imports.
const SEED_EXPENSE = [
  'Groceries', 'Dining out', 'Housing', 'Utilities', 'Transport', 'Health',
  'Insurance', 'Childcare & school', 'Clothing', 'Household goods',
  'Subscriptions', 'Savings & transfers', 'Other',
];
const SEED_INCOME = ['Salary', 'Benefits', 'Other income'];
const SEED_TRANSFER = ['Internal transfer'];
const SEED_RULES = [
  { pattern: 'colruyt', category: 'Groceries' },
  { pattern: 'delhaize', category: 'Groceries' },
  { pattern: 'bio-planet', category: 'Groceries' },
  { pattern: 'lidl', category: 'Groceries' },
];

export function getMetaValue(db, key) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? row.value : null;
}

export function setMetaValue(db, key, value) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

export function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)');
  let current = parseInt(getMetaValue(db, 'schema_version') || '0', 10);
  for (const mig of MIGRATIONS) {
    if (mig.version > current) {
      db.exec('BEGIN');
      try {
        db.exec(mig.sql);
        setMetaValue(db, 'schema_version', mig.version);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      current = mig.version;
    }
  }
  if (current !== SCHEMA_VERSION) {
    throw new Error(`Schema version mismatch: db=${current}, code=${SCHEMA_VERSION}`);
  }
  ensureIdentity(db);
  seedIfEmpty(db);
}

function ensureIdentity(db) {
  if (!getMetaValue(db, 'device_id')) {
    setMetaValue(db, 'device_id', randomDeviceId());
  }
  if (!getMetaValue(db, 'txn_counter')) {
    setMetaValue(db, 'txn_counter', '0');
  }
  if (!getMetaValue(db, 'bundle_counter')) {
    setMetaValue(db, 'bundle_counter', '0');
  }
}

function seedIfEmpty(db) {
  const count = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c;
  if (count > 0) return;
  const now = new Date().toISOString();
  const insCat = db.prepare('INSERT INTO categories (name, type, sort) VALUES (?, ?, ?)');
  db.exec('BEGIN');
  try {
    SEED_EXPENSE.forEach((name, i) => insCat.run(name, 'expense', i));
    SEED_INCOME.forEach((name, i) => insCat.run(name, 'income', 100 + i));
    SEED_TRANSFER.forEach((name, i) => insCat.run(name, 'transfer', 200 + i));
    const insRule = db.prepare(
      'INSERT INTO rules (match_type, match_field, pattern, normalized_pattern, category_id, priority, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    SEED_RULES.forEach((r, i) => {
      const cat = db.prepare('SELECT id FROM categories WHERE name = ? AND type = ?').get(r.category, 'expense');
      insRule.run('contains', 'counterparty', r.pattern, r.pattern, cat.id, i + 1, now);
    });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
