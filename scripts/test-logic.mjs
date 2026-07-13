// Unit tests for the shared data layer, run over better-sqlite3 (the same
// logic runs on sql.js in the browser; scripts/verify.mjs proves that path).
//
//   npm test          (or: node scripts/test-logic.mjs)
//
// Fast (<2s) and dependency-free beyond the app's own modules; run it after
// every change to shared/.

import Database from 'better-sqlite3';
import { migrate } from '../shared/schema.js';
import { createApi } from '../shared/logic.js';
import { parseAmountToCents, parseDateWithFormat, formatCents, normalizeText } from '../shared/util.js';

let passed = 0;
let failed = 0;
const failures = [];
function check(cond, name) {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`); }
}
function throws(fn, name) {
  try { fn(); check(false, name); } catch { check(true, name); }
}
function freshApi() {
  const db = new Database(':memory:');
  migrate(db);
  return createApi(db);
}

// ---------------------------------------------------------------- pure utils

console.log('-- money parsing');
check(parseAmountToCents('-87,34', ',', '.') === -8734, 'comma decimal: -87,34 -> -8734');
check(parseAmountToCents('2.450,00', ',', '.') === 245000, 'dot thousands: 2.450,00 -> 245000');
check(parseAmountToCents('1 234,56', ',', ' ') === 123456, 'space thousands: 1 234,56 -> 123456');
check(parseAmountToCents('12.34', '.', '') === 1234, 'dot decimal: 12.34 -> 1234');
check(parseAmountToCents('(50,00)', ',', '.') === -5000, 'parenthesized negative');
check(parseAmountToCents('€ 10,00', ',', '.') === 1000, 'currency symbol stripped');
check(parseAmountToCents('12.50', ',', '.') === null,
  'REGRESSION: dot-thousands with non-3-digit group is an error, not a 100x amount');
check(parseAmountToCents('1.234.567,89', ',', '.') === 123456789, 'valid multi-group thousands still parse');
check(parseAmountToCents('abc', ',', '.') === null, 'garbage rejected');
check(formatCents(-8734) === '-87,34 €', 'formatCents European style (non-breaking space before €)');
check(formatCents(123456789, { withSymbol: false }) === '1.234.567,89', 'formatCents grouping');

console.log('-- dates & normalization');
check(parseDateWithFormat('03/07/2026', 'DD/MM/YYYY') === '2026-07-03', 'DD/MM/YYYY');
check(parseDateWithFormat('2026-07-03', 'YYYY-MM-DD') === '2026-07-03', 'YYYY-MM-DD');
check(parseDateWithFormat('31/02/2026', 'DD/MM/YYYY') === null, 'impossible date rejected');
check(normalizeText('  Crème   BRÛLÉE ') === 'creme brulee', 'normalize: diacritics + whitespace + case');

// ---------------------------------------------------------------- CSV import

console.log('-- bank CSV import');
const FIXTURE = `Date;Amount;Counterparty;Communication
03/07/2026;-87,34;COLRUYT 1450 GENT;Card payment
03/07/2026;-12,50;BIO-PLANET GENT;Card payment
25/06/2026;2.450,00;ACME PAYROLL;Salary June
28/06/2026;-950,00;LANDLORD BV;Rent July
30/06/2026;-64,20;TELECOM BE;Subscription`;
const MAPPING = { delimiter: ';', decimal_sep: ',', thousands_sep: '.', date_format: 'DD/MM/YYYY', has_header: true, col_sign_mode: 'signed', col_date: 0, col_amount: 1, col_counterparty: 2, col_description: 3 };

const api = freshApi();
api.call('setDeviceName', { name: 'Test A' });
const accounts = api.call('addAccount', { name: 'Joint current', owner_label: 'joint', kind: 'joint' });
const acct = accounts[0];

const imp = api.call('importBank', { text: FIXTURE, mapping: MAPPING, account_id: acct.id, bank_label: 'Test bank' });
check(imp.imported === 5 && imp.duplicates === 0, 'first import: 5 new');
check(imp.auto_categorized === 2, 'seed rules categorize colruyt + bio-planet');
const imp2 = api.call('importBank', { text: FIXTURE, mapping: MAPPING, account_id: acct.id, profile_id: imp.profile_id });
check(imp2.imported === 0 && imp2.duplicates === 5, 're-import is idempotent');
check(api.call('listProfiles').length === 1, 'profile saved once');

console.log('-- large import (SQL parameter chunking)');
const bigRows = ['Date;Amount;Counterparty;Communication'];
for (let i = 0; i < 1500; i++) {
  bigRows.push(`01/06/2026;-1,0${i % 10};PAYEE ${i};row ${i}`);
}
const bigImp = api.call('importBank', { text: bigRows.join('\n'), mapping: MAPPING, account_id: acct.id, profile_id: imp.profile_id });
check(bigImp.imported === 1500, 'REGRESSION: 1500-row import survives the SQLite bound-parameter limit');
check(bigImp.uncategorized === 1500, 'uncategorized count computed across chunks');

// ---------------------------------------------------------------- rules

console.log('-- rule learning');
const boot = api.call('getBootstrap');
const subs = boot.categories.find((c) => c.name === 'Subscriptions');
const telecom = api.call('queryTransactions', { search: 'telecom' }).rows[0];
api.call('setTxnCategory', { txn_ids: [telecom.txn_id], category_id: subs.id, create_rule: { pattern: 'TELECOM BE' } });
const manual = api.call('addManualTransaction', { account_id: acct.id, booking_date: '2026-07-05', amount_cents: -6420, counterparty: 'TELECOM BE' });
check(api.call('queryTransactions', { search: 'telecom' }).rows.every((t) => t.category_name === 'Subscriptions'),
  'manual add auto-categorized on insert by learned rule');
throws(() => api.call('addRule', { match_type: 'regex', pattern: '([', category_id: subs.id }), 'invalid regex rule rejected');

// ---------------------------------------------------------------- transfers

console.log('-- transfers');
const accounts2 = api.call('addAccount', { name: 'Savings', owner_label: 'joint', kind: 'savings' });
const sav = accounts2.find((a) => a.name === 'Savings');
const out = api.call('addManualTransaction', { account_id: acct.id, booking_date: '2026-07-06', amount_cents: -10000, counterparty: 'To savings' });
const inn = api.call('addManualTransaction', { account_id: sav.id, booking_date: '2026-07-06', amount_cents: 10000, counterparty: 'From current' });
const ovBefore = api.call('monthlyOverview', { month: '2026-07' });
api.call('markTransfer', { txn_ids: [out.txn_id, inn.txn_id] });
const ovMarked = api.call('monthlyOverview', { month: '2026-07' });
check(ovMarked.income_cents === ovBefore.income_cents - 10000, 'transfer excluded from income');
check(ovMarked.expense_cents === ovBefore.expense_cents + 10000, 'transfer excluded from expense');
api.call('unmarkTransfer', { txn_ids: [out.txn_id, inn.txn_id] });
const rowOut = api.call('queryTransactions', { search: 'to savings' }).rows[0];
check(rowOut.is_transfer === 0 && rowOut.category_id === null,
  'REGRESSION: unmark clears the Internal transfer category, not just the flag');
const ovUnmarked = api.call('monthlyOverview', { month: '2026-07' });
check(ovUnmarked.income_cents === ovBefore.income_cents && ovUnmarked.expense_cents === ovBefore.expense_cents,
  'unmarked pair re-enters the totals');

// ---------------------------------------------------------------- restock

console.log('-- restock reconciliation');
const restock = JSON.stringify({ purchases: [
  { date: '2026-07-03', item_name: 'Milk', qty: 2, unit: 'l', price_cents: 2500, store: 'Colruyt', device: 'a' },
  { date: '2026-07-03', item_name: 'Bread', qty: 1, price_cents: 3200, store: 'Colruyt', device: 'a' },
  { date: '2026-07-03', item_name: 'Cheese', qty: 1, price_cents: 3000, store: 'Colruyt', device: 'a' },
] });
check(api.call('importRestock', { text: restock }).imported === 3, 'restock JSON import');
check(api.call('importRestock', { text: restock }).duplicates === 3, 'restock re-import dedups');
const colruytRow = api.call('queryTransactions', { search: 'colruyt 1450' }).rows[0];
check(colruytRow.grocery_match?.total_cents === 8700, 'basket matched within tolerance and window');

// ---------------------------------------------------------------- sync

console.log('-- two-device sync');
const apiB = freshApi();
apiB.call('setDeviceName', { name: 'Test B' });
const bundle = api.call('buildSyncBundle');
const applied = apiB.call('applySyncBundle', { text: bundle.text });
check(applied.new_transactions > 0 && applied.new_accounts === 2, 'bundle applies on device B');
const applied2 = apiB.call('applySyncBundle', { text: bundle.text });
check(applied2.already_known === true && applied2.new_transactions === 0, 'known bundle is a no-op');
const fpA = api.call('queryTransactions', { limit: 100000 }).rows.map((t) => t.fingerprint).sort();
const fpB = apiB.call('queryTransactions', { limit: 100000 }).rows.map((t) => t.fingerprint).sort();
check(JSON.stringify(fpA) === JSON.stringify(fpB), 'devices converge on identical fingerprints');
throws(() => apiB.call('applySyncBundle', { text: 'not a bundle' }), 'garbage bundle rejected with a clear error');

// ---------------------------------------------------------------- backup

console.log('-- backup');
const backup = api.call('exportBackup');
const apiC = freshApi();
apiC.call('importBackup', { backup });
check(apiC.call('queryTransactions', { limit: 100000 }).total === api.call('queryTransactions', { limit: 100000 }).total,
  'backup round-trip preserves all transactions');
check(apiC.call('getBootstrap').device_id !== api.call('getBootstrap').device_id,
  'restore keeps the local device identity');
// hostile backup: unknown/injected column names must not reach SQL
const hostile = JSON.parse(JSON.stringify(backup));
hostile.data.accounts = hostile.data.accounts.map((a) => ({ ...a, 'evil"); DROP TABLE accounts; --': 1 }));
const apiD = freshApi();
apiD.call('importBackup', { backup: hostile });
check(apiD.call('listAccounts').length === 2, 'REGRESSION: injected backup column names are ignored, restore still works');
throws(() => apiD.call('importBackup', { backup: { format: 'nope' } }), 'non-Ledger file rejected');

// ---------------------------------------------------------------- API surface

console.log('-- API dispatch');
throws(() => api.call('constructor'), 'REGRESSION: prototype names are not callable methods');
throws(() => api.call('noSuchMethod'), 'unknown method rejected');

console.log('-- CSV export');
api.call('addManualTransaction', { account_id: acct.id, booking_date: '2026-07-07', amount_cents: -100, counterparty: '=HYPERLINK("http://evil")' });
const csv = api.call('exportRegisterCsv', {});
check(csv.csv.includes(`"'=HYPERLINK`), 'REGRESSION: formula-injection payee is neutralized in CSV export');

console.log(`\n== UNIT RESULT: ${passed} passed, ${failed} failed ==`);
if (failed > 0) {
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
process.exit(0);
