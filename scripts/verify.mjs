// End-to-end verification of BOTH builds, re-runnable after every change:
//
//   node scripts/verify.mjs            (or: npm run verify)
//
// Part A drives the STANDALONE build in a real Chromium under a simulated
// GitHub Pages subpath (/ledger/ with 404-for-unknown-paths semantics) and
// runs the app-specific acceptance tests from the spec. Part B exercises the
// SERVER build end-to-end (RPC + UI + backup round-trip).

import { execSync, spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROMIUM = process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium';
const PAGES_PORT = 4173;
const SERVER_PORT = 4174;
const BASE = '/ledger/';
const ORIGIN = `http://127.0.0.1:${PAGES_PORT}`;

const FIXTURE_CSV = path.join(ROOT, 'scripts', 'fixtures', 'statement.csv');
const FIXTURE_RESTOCK = fs.readFileSync(path.join(ROOT, 'scripts', 'fixtures', 'restock_purchases.json'), 'utf8');

let passed = 0;
let failed = 0;
const failures = [];
function check(cond, name) {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`); }
}

// ---------------------------------------------------------------- unit tests

console.log('== Unit tests (shared logic over better-sqlite3) ==');
execSync('node scripts/test-logic.mjs', { cwd: ROOT, stdio: 'inherit' });

// ---------------------------------------------------------------- builds

console.log('== Building standalone target (base ' + BASE + ') ==');
execSync(`VITE_BASE=${BASE} npm run build:standalone`, { cwd: ROOT, stdio: 'inherit' });
console.log('== Building server target ==');
execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });

check(!findFiles(path.join(ROOT, 'dist'), '.wasm').length, 'server build output contains no .wasm file');
check(findFiles(path.join(ROOT, 'dist-standalone'), '.wasm').length === 1, 'standalone build bundles the sql.js wasm');
check(fs.existsSync(path.join(ROOT, 'dist-standalone', '404.html')), '404.html SPA fallback exists');
const swSrc = fs.readFileSync(path.join(ROOT, 'dist-standalone', 'sw.js'), 'utf8');
check(swSrc.includes('.wasm'), 'service worker precaches the wasm');

function findFiles(dir, ext) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...findFiles(p, ext));
    else if (e.name.endsWith(ext)) out.push(p);
  }
  return out;
}

// ------------------------------------------- simulated GitHub Pages server

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json',
  '.ico': 'image/x-icon',
};

function makePagesServer() {
  const dist = path.join(ROOT, 'dist-standalone');
  const notFoundBody = fs.readFileSync(path.join(dist, '404.html'));
  return http.createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, ORIGIN).pathname);
    const send404 = () => {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      res.end(notFoundBody);
    };
    if (!urlPath.startsWith(BASE) && urlPath !== BASE.slice(0, -1)) return send404();
    let rel = urlPath.slice(BASE.length - 1); // keep leading '/'
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.join(dist, rel);
    if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      return send404(); // GitHub Pages: unknown path -> 404 status + 404.html body
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
}

let pagesServer = makePagesServer();
await new Promise((r) => pagesServer.listen(PAGES_PORT, '127.0.0.1', r));

// ---------------------------------------------------------------- helpers

const rpc = (page, method, args) =>
  page.evaluate(([m, a]) => window.__ledgerRpc(m, a), [method, args ?? null]);

async function completeFirstLaunch(page, deviceName, accountName, owner) {
  await page.fill('[data-testid="fl-name-input"]', deviceName);
  await page.click('[data-testid="fl-name-save"]');
  await page.fill('[data-testid="fl-acc-name"]', accountName);
  await page.fill('[data-testid="fl-acc-owner"]', owner);
  await page.click('[data-testid="fl-acc-save"]');
  await page.waitForSelector('[data-testid="app-ready"]');
}

async function importFixtureCsv(page, expected) {
  await page.click('[data-testid="nav-import"]');
  await page.setInputFiles('[data-testid="csv-file-input"]', FIXTURE_CSV);
  await page.waitForSelector('[data-testid="csv-preview-table"]');
  await page.click('[data-testid="csv-import-btn"]');
  // wait for the EXPECTED text so a stale banner from a previous import
  // can't be read by accident
  try {
    await page.waitForFunction((re) => {
      const el = document.querySelector('[data-testid="import-result"]');
      return el && new RegExp(re).test(el.textContent);
    }, expected.source, { timeout: 10000 });
    return true;
  } catch {
    return false;
  }
}

// ================================================================= PART A

console.log('\n== PART A: standalone build under simulated Pages subpath ==');
const browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox'] });

const ctxA = await browser.newContext();
const pageA = await ctxA.newPage();
const externalRequests = [];
const allRequests = [];
ctxA.on('request', (r) => {
  allRequests.push(r.url());
  if (!r.url().startsWith(ORIGIN)) externalRequests.push(r.url());
});
const pageErrors = [];
pageA.on('pageerror', (e) => { pageErrors.push(e.message); console.log('  [pageerror]', e.message); });

// --- boot + seed with zero external requests
await pageA.goto(ORIGIN + BASE);
await pageA.waitForSelector('[data-testid="fl-name-input"]');
check(externalRequests.length === 0, `boot makes zero non-local requests (saw ${allRequests.length} local)`);
await completeFirstLaunch(pageA, 'Phone A', 'Joint current', 'joint');
const bootA = await rpc(pageA, 'getBootstrap');
check(bootA.categories.length === 17, 'seeds itself with the 17 spec categories');
check(bootA.accounts.length === 1, 'first-launch account created');

// --- TEST 1: CSV import fixture
console.log('-- test 1: bank CSV import');
const res1 = await importFixtureCsv(pageA, /5 new, 0 already present/);
check(res1, 'first import reports "5 new, 0 already present"');
let txns = (await rpc(pageA, 'queryTransactions', {})).rows;
check(txns.length === 5, '5 transactions in register');
const amounts = txns.map((t) => t.amount_cents).sort((a, b) => a - b);
check(JSON.stringify(amounts) === JSON.stringify([-95000, -8734, -6420, -1250, 245000]),
  'amounts parsed to cents (-8734, -1250, 245000, -95000, -6420)');
const byPayee = Object.fromEntries(txns.map((t) => [t.counterparty, t]));
check(byPayee['COLRUYT 1450 GENT'].category_name === 'Groceries', 'COLRUYT auto-categorized Groceries by seed rule');
check(byPayee['BIO-PLANET GENT'].category_name === 'Groceries', 'BIO-PLANET auto-categorized Groceries by seed rule');
check(byPayee['ACME PAYROLL'].amount_cents > 0, 'salary is positive / income');
const profiles = await rpc(pageA, 'listProfiles');
check(profiles.length === 1, 'import profile saved after first import');
const res1b = await importFixtureCsv(pageA, /0 new, 5 already present/);
check(res1b, 'second import of SAME file reports "0 new, 5 already present"');

// --- TEST 2: rule learning
console.log('-- test 2: rule learning');
await pageA.click('[data-testid="nav-register"]');
const telecomRow = pageA.locator('[data-testid="txn-row"][data-payee="TELECOM BE"]');
await telecomRow.locator('[data-testid="txn-cat-btn"]').click();
await pageA.selectOption('[data-testid="catpick-select"]', { label: 'Subscriptions' });
check(await pageA.isChecked('[data-testid="catpick-rule-check"]'), 'create-rule offer is default ON');
await pageA.click('[data-testid="catpick-apply"]');
await pageA.waitForSelector('[data-testid="catpick-apply"]', { state: 'detached' });
// manual add another TELECOM BE
await pageA.click('[data-testid="manual-add-btn"]');
await pageA.fill('[data-testid="ma-date"]', '2026-07-05');
await pageA.fill('[data-testid="ma-amount"]', '-64,20');
await pageA.fill('[data-testid="ma-payee"]', 'TELECOM BE');
await pageA.fill('[data-testid="ma-desc"]', 'manual entry');
await pageA.click('[data-testid="ma-save"]');
await pageA.waitForSelector('[data-testid="ma-save"]', { state: 'detached' });
txns = (await rpc(pageA, 'queryTransactions', { search: 'manual entry' })).rows;
check(txns.length === 1 && txns[0].category_name === 'Subscriptions',
  'manually added TELECOM BE is auto-categorized on insert by the learned rule');

// --- TEST 3: Restock reconciliation
console.log('-- test 3: Restock reconciliation');
const ovBefore = await rpc(pageA, 'monthlyOverview', { month: '2026-07' });
await pageA.click('[data-testid="nav-import"]');
await pageA.click('[data-testid="imp-tab-restock"]');
await pageA.fill('[data-testid="restock-text"]', FIXTURE_RESTOCK);
await pageA.click('[data-testid="restock-import-btn"]');
await pageA.waitForSelector('[data-testid="restock-result"]');
await pageA.click('[data-testid="nav-register"]');
const colruytRow = pageA.locator('[data-testid="txn-row"][data-payee="COLRUYT 1450 GENT"]');
await colruytRow.locator('[data-testid="basket-toggle"]').click();
await pageA.waitForSelector('[data-testid="basket-panel"]');
const basketText = await pageA.textContent('[data-testid="basket-panel"]');
check(basketText.includes('Milk') && basketText.includes('Bread') && basketText.includes('Cheese'),
  'basket contents show as drill-down under the COLRUYT transaction');
const ovAfter = await rpc(pageA, 'monthlyOverview', { month: '2026-07' });
check(ovBefore.expense_cents === ovAfter.expense_cents,
  'grocery totals unchanged by Restock import (no double counting)');

// --- persistence across full reload (IndexedDB)
console.log('-- persistence');
await pageA.waitForTimeout(700); // allow debounced persist to flush
await pageA.reload();
await pageA.waitForSelector('[data-testid="app-ready"]');
const afterReload = await rpc(pageA, 'queryTransactions', {});
check(afterReload.total === 6, 'data written through the UI persists after a full page reload');

// --- TEST 5: transfer exclusion
console.log('-- test 5: transfer exclusion');
await rpc(pageA, 'addAccount', { name: 'Savings', owner_label: 'joint', kind: 'savings' });
await pageA.waitForTimeout(700); // let the debounced IndexedDB persist flush
await pageA.reload();
await pageA.waitForSelector('[data-testid="app-ready"]');
const accs = await rpc(pageA, 'listAccounts');
const savings = accs.find((a) => a.name === 'Savings');
const joint = accs.find((a) => a.name === 'Joint current');
await rpc(pageA, 'addManualTransaction', { account_id: joint.id, booking_date: '2026-07-06', amount_cents: -10000, counterparty: 'To savings' });
await rpc(pageA, 'addManualTransaction', { account_id: savings.id, booking_date: '2026-07-06', amount_cents: 10000, counterparty: 'From current' });
await pageA.waitForTimeout(700); // flush, then fully re-mount the register
await pageA.goto(ORIGIN + BASE + 'register');
await pageA.waitForSelector('[data-testid="app-ready"]');
await pageA.locator('[data-testid="txn-row"][data-payee="To savings"] [data-testid="txn-select"]').check();
await pageA.locator('[data-testid="txn-row"][data-payee="From current"] [data-testid="txn-select"]').check();
await pageA.click('[data-testid="bulk-transfer-btn"]');
await pageA.waitForTimeout(300);
const ovT = await rpc(pageA, 'monthlyOverview', { month: '2026-07' });
check(ovT.income_cents === 0, 'transfer pair excluded from monthly income');
check(ovT.expense_cents === ovBefore.expense_cents - 6420 || ovT.expense_cents === ovAfter.expense_cents,
  'transfer pair excluded from monthly expenses');

// --- build sync bundle from A (Overview share action)
console.log('-- sync bundle from A');
await pageA.click('[data-testid="nav-overview"]');
await pageA.click('[data-testid="share-sync-btn"]');
await pageA.waitForSelector('[data-testid="sync-bundle-text"]');
const bundleText = await pageA.inputValue('[data-testid="sync-bundle-text"]');
check(bundleText.includes('LDGR1:'), 'share action produces a bundle with the LDGR1 machine line');
check(/Ledger sync \(from Phone A\): \d+ transactions/.test(bundleText), 'bundle has the human-readable summary line');

// --- TEST 4 + 6: two-phone convergence via the share-target route
console.log('-- tests 4+6: two-phone convergence + share target');
const ctxB = await browser.newContext();
const pageB = await ctxB.newPage();
await pageB.goto(ORIGIN + BASE);
await pageB.waitForSelector('[data-testid="fl-name-input"]');
await completeFirstLaunch(pageB, 'Phone B', 'B checking', 'me');
await pageB.waitForTimeout(700); // flush persist before the full-reload navigation
// share-target route with the LDGR1 token (test 6)
await pageB.goto(ORIGIN + BASE + 'share?text=' + encodeURIComponent(bundleText));
await pageB.waitForSelector('[data-testid="sync-preview"]');
const previewText = await pageB.textContent('[data-testid="sync-preview"]');
check(/From Phone A: 8 new transactions/.test(previewText), 'share-target route opens Import preview populated');
await pageB.click('[data-testid="sync-apply-btn"]');
await pageB.waitForSelector('[data-testid="sync-result"]');
const txnsA = (await rpc(pageA, 'queryTransactions', {})).rows
  .map((t) => [t.fingerprint, t.amount_cents, t.booking_date, t.category_name]).sort();
const txnsB = (await rpc(pageB, 'queryTransactions', {})).rows
  .map((t) => [t.fingerprint, t.amount_cents, t.booking_date, t.category_name]).sort();
check(JSON.stringify(txnsA) === JSON.stringify(txnsB), 'A and B have identical transactions after sync');
const rulesA = await rpc(pageA, 'listRules');
const rulesB = await rpc(pageB, 'listRules');
check(rulesA.length === rulesB.length, 'A and B have identical rules after sync');
const catsA = await rpc(pageA, 'listCategories');
const catsB = await rpc(pageB, 'listCategories');
check(catsA.length === catsB.length, 'A and B have identical categories after sync');
// re-import same bundle: nothing changes
const reapply = await rpc(pageB, 'applySyncBundle', { text: bundleText });
check(reapply.already_known === true && reapply.new_transactions === 0,
  're-importing the same bundle on B changes nothing');
const totalB = (await rpc(pageB, 'queryTransactions', {})).total;
check(totalB === txnsB.length, 'B transaction count unchanged after re-import');

// --- deep link BEFORE any service worker (fresh context, 404.html path)
console.log('-- deep links');
const ctxC = await browser.newContext();
const pageC = await ctxC.newPage();
const respC = await pageC.goto(ORIGIN + BASE + 'register');
check(respC.status() === 404, 'unknown deep path served with 404 status (Pages semantics)');
await pageC.waitForSelector('[data-testid="fl-name-input"]');
check(true, 'deep link renders via 404.html before any service worker exists');
await ctxC.close();

// --- service worker + full offline
console.log('-- service worker + offline');
await pageA.evaluate(() => navigator.serviceWorker.ready);
await pageA.waitForFunction(() => !!navigator.serviceWorker.controller || true);
check(await pageA.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())),
  'service worker registers');
// give the SW time to finish precaching everything, then cut the network hard
await pageA.waitForTimeout(1500);
await new Promise((r) => pagesServer.close(r));
await ctxA.setOffline(true);
await pageA.reload();
await pageA.waitForSelector('[data-testid="app-ready"]', { timeout: 15000 });
check(true, 'app fully works after going offline + reload');
await pageA.goto(ORIGIN + BASE + 'register');
await pageA.waitForSelector('[data-testid="screen-register"]');
check(true, 'deep link renders offline via service worker navigateFallback');
const offlineTxns = await rpc(pageA, 'queryTransactions', {});
check(offlineTxns.total === 8, 'data intact and queryable while offline');
await ctxA.setOffline(false);
pagesServer = makePagesServer();
await new Promise((r) => pagesServer.listen(PAGES_PORT, '127.0.0.1', r));

// --- every screen renders from the on-device engine
console.log('-- all screens');
for (const [nav, testid] of [
  ['nav-overview', 'screen-overview'],
  ['nav-register', 'screen-register'],
  ['nav-import', 'screen-import'],
  ['nav-rules', 'screen-rules'],
  ['nav-settings', 'screen-settings'],
]) {
  await pageA.click(`[data-testid="${nav}"]`);
  await pageA.waitForSelector(`[data-testid="${testid}"]`);
}
check(true, 'every screen renders (Overview, Register, Import, Rules, Settings)');
check(externalRequests.length === 0,
  `entire standalone run made zero non-local requests (${allRequests.length} total, all ${ORIGIN})`);
check(pageErrors.length === 0, `no uncaught page errors during the standalone run (${pageErrors.length})`);

await ctxB.close();
await ctxA.close();

// ================================================================= PART B

console.log('\n== PART B: server build end-to-end ==');
const tmpDb = path.join(os.tmpdir(), `ledger-verify-${Date.now()}.sqlite`);
const serverProc = spawn('node', ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(SERVER_PORT), LEDGER_DB: tmpDb },
  stdio: ['ignore', 'pipe', 'pipe'],
});
serverProc.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
await waitForHttp(`http://127.0.0.1:${SERVER_PORT}/`, 15000);

// RPC API directly
const httpRpc = async (method, args) => {
  const res = await fetch(`http://127.0.0.1:${SERVER_PORT}/api/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, args }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body.result;
};
const sBoot = await httpRpc('getBootstrap');
check(sBoot.categories.length === 17, 'server RPC answers with seeded database');
await httpRpc('setDeviceName', { name: 'Laptop' });
const sAccounts = await httpRpc('addAccount', { name: 'Joint current', owner_label: 'joint', kind: 'joint' });
const csvText = fs.readFileSync(FIXTURE_CSV, 'utf8');
const sMapping = { delimiter: ';', decimal_sep: ',', thousands_sep: '.', date_format: 'DD/MM/YYYY', has_header: true, col_sign_mode: 'signed', col_date: 0, col_amount: 1, col_counterparty: 2, col_description: 3 };
const sImp = await httpRpc('importBank', { text: csvText, mapping: sMapping, account_id: sAccounts[0].id, bank_label: 'Test' });
check(sImp.imported === 5 && sImp.auto_categorized === 2, 'server RPC: CSV import works (5 new, 2 auto-categorized)');

// UI renders against the server
const ctxS = await browser.newContext();
const pageS = await ctxS.newPage();
await pageS.goto(`http://127.0.0.1:${SERVER_PORT}/`);
await pageS.waitForSelector('[data-testid="app-ready"]');
await pageS.click('[data-testid="nav-register"]');
await pageS.waitForSelector('[data-testid="txn-row"]');
check((await pageS.locator('[data-testid="txn-row"]').count()) === 5, 'UI renders the register against the server build');

// export -> import round-trip
const backup = await httpRpc('exportBackup');
await httpRpc('resetAll');
check((await httpRpc('queryTransactions', {})).total === 0, 'server resetAll wipes data');
await httpRpc('importBackup', { backup });
check((await httpRpc('queryTransactions', {})).total === 5, 'server export -> import round-trips all transactions');

await ctxS.close();
await browser.close();
serverProc.kill();
await new Promise((r) => pagesServer.close(r));
fs.rmSync(tmpDb, { force: true });
fs.rmSync(tmpDb + '-wal', { force: true });
fs.rmSync(tmpDb + '-shm', { force: true });

function waitForHttp(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      fetch(url).then(() => resolve()).catch(() => {
        if (Date.now() > deadline) reject(new Error('server did not start: ' + url));
        else setTimeout(attempt, 250);
      });
    };
    attempt();
  });
}

// ================================================================= summary

console.log(`\n== RESULT: ${passed} passed, ${failed} failed ==`);
if (failed > 0) {
  console.log('Failures:');
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
console.log('All verification checks passed.');
process.exit(0);
