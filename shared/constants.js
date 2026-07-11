// Single constants file — every tunable named in the spec lives here.

// Grocery basket vs bank transaction matching (Restock reconciliation)
export const RECONCILE_DATE_WINDOW_DAYS = 3;
export const RECONCILE_AMOUNT_TOLERANCE_CENTS = 100;

// Transactions included in every outgoing sync bundle
export const SYNC_WINDOW_DAYS = 120;

// Data format versions
export const SCHEMA_VERSION = 1;
export const BACKUP_FORMAT_VERSION = 1;
export const SYNC_BUNDLE_VERSION = 1;

// Machine-line prefix for share bundles
export const SYNC_PREFIX = 'LDGR1:';

export const DEFAULT_CURRENCY = 'EUR';
