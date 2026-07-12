import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { rpc } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, useDebounced } from '../components.jsx';
import { formatCents } from '../../shared/util.js';

const DEFAULT_MAPPING = {
  // Assumed default profile (editable, not fixed): semicolon delimiter, comma
  // decimal, dot thousands, DD/MM/YYYY, UTF-8, single signed amount column,
  // columns [Date; Amount; Counterparty; Communication].
  delimiter: ';',
  decimal_sep: ',',
  thousands_sep: '.',
  date_format: 'DD/MM/YYYY',
  encoding: 'utf-8',
  has_header: true,
  col_sign_mode: 'signed',
  col_date: 0,
  col_amount: 1,
  col_debit: null,
  col_credit: null,
  col_counterparty: 2,
  col_description: 3,
  col_counterparty_account: null,
  col_bank_reference: null,
  col_category: null,
};

export default function ImportScreen({ shareTarget = false }) {
  const [params] = useSearchParams();
  const sharedText = shareTarget ? (params.get('text') || '') : '';
  const [tab, setTab] = useState(shareTarget ? 'sync' : 'bank');
  const tabs = [
    ['bank', 'Bank CSV'],
    ['sheet', 'Old sheet'],
    ['restock', 'Restock'],
    ['sync', 'Sync'],
  ];
  return (
    <div className="p-4" data-testid="screen-import">
      <h1 className="text-xl font-bold mb-3">Import</h1>
      <div className="flex gap-1 mb-4 bg-slate-200 rounded-lg p-1">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            className={`flex-1 rounded-md px-2 py-2 text-xs font-semibold ${tab === id ? 'bg-white shadow-sm' : 'text-slate-600'}`}
            onClick={() => setTab(id)}
            data-testid={`imp-tab-${id}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'bank' && <CsvImporter kind="bank" />}
      {tab === 'sheet' && <CsvImporter kind="sheet" />}
      {tab === 'restock' && <RestockImport />}
      {tab === 'sync' && <SyncImport initialText={sharedText} />}
    </div>
  );
}

// ---------------------------------------------------------------- CSV mapper

function CsvImporter({ kind }) {
  const { boot, reload } = useApp();
  const [buffer, setBuffer] = useState(null);
  const [fileName, setFileName] = useState('');
  const [text, setText] = useState('');
  const [mapping, setMapping] = useState(DEFAULT_MAPPING);
  const [accountId, setAccountId] = useState(boot.accounts[0]?.id || '');
  const [bankLabel, setBankLabel] = useState('');
  const [profileId, setProfileId] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    rpc('listProfiles').then(setProfiles).catch(() => {});
  }, [result]);

  const decode = useCallback((buf, encoding) => {
    try { return new TextDecoder(encoding === 'latin1' ? 'iso-8859-1' : 'utf-8').decode(buf); }
    catch { return new TextDecoder().decode(buf); }
  }, []);

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setResult(null);
    setErr(null);
    const buf = await file.arrayBuffer();
    setBuffer(buf);
    setFileName(file.name);
    const decoded = decode(buf, mapping.encoding);
    setText(decoded);
    if (kind === 'bank') {
      const firstLine = decoded.split(/\r?\n/)[0] || '';
      try {
        const match = await rpc('matchProfile', { first_line: firstLine });
        if (match) applyProfile(match);
      } catch { /* no matching profile — keep defaults */ }
    }
  };

  const applyProfile = (p) => {
    setProfileId(p.id);
    setBankLabel(p.bank_label);
    if (p.account_id_default) setAccountId(p.account_id_default);
    setMapping((m) => ({
      ...m,
      delimiter: p.delimiter,
      decimal_sep: p.decimal_sep,
      thousands_sep: p.thousands_sep,
      date_format: p.date_format,
      encoding: p.encoding,
      has_header: !!p.has_header,
      col_sign_mode: p.col_sign_mode,
      col_date: p.col_date,
      col_amount: p.col_amount,
      col_debit: p.col_debit,
      col_credit: p.col_credit,
      col_counterparty: p.col_counterparty,
      col_description: p.col_description,
      col_counterparty_account: p.col_counterparty_account,
      col_bank_reference: p.col_bank_reference,
    }));
  };

  // re-decode when encoding changes
  useEffect(() => {
    if (buffer) setText(decode(buffer, mapping.encoding));
  }, [mapping.encoding, buffer, decode]);

  const debouncedMapping = useDebounced(mapping, 200);
  useEffect(() => {
    if (!text) { setPreview(null); return; }
    let cancelled = false;
    rpc('previewImport', { text, mapping: debouncedMapping })
      .then((p) => { if (!cancelled) { setPreview(p); setErr(null); } })
      .catch((e) => { if (!cancelled) setErr(e); });
    return () => { cancelled = true; };
  }, [text, debouncedMapping]);

  const doImport = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await rpc('importBank', {
        text,
        mapping,
        account_id: Number(accountId),
        bank_label: bankLabel || fileName.replace(/\.[^.]+$/, ''),
        profile_id: kind === 'bank' ? profileId : null,
      });
      setResult(res);
      if (kind === 'bank') setProfileId(res.profile_id);
      await reload();
    } catch (e) { setErr(e); }
    setBusy(false);
  };

  const set = (k, v) => setMapping((m) => ({ ...m, [k]: v }));
  const colCount = preview?.column_count || 0;
  const colOptions = Array.from({ length: colCount }, (_, i) => ({
    value: i,
    label: preview?.header?.[i] ? `${i + 1}: ${preview.header[i]}` : `Column ${i + 1}`,
  }));

  return (
    <div>
      {kind === 'sheet' && (
        <p className="text-sm text-slate-600 mb-3">
          Seed Ledger from a CSV export of your old budgeting sheet. If it has a
          category column, your past choices become rules for future bank imports.
          <span className="block text-xs text-amber-700 mt-1">
            The default column layout below is an assumption — adjust it to match your sheet.
          </span>
        </p>
      )}
      <label className="btn-secondary w-full mb-3 cursor-pointer">
        {fileName ? `File: ${fileName}` : 'Choose CSV file…'}
        <input
          ref={fileRef} type="file" accept=".csv,.txt,text/csv" className="hidden"
          onChange={onFile} data-testid="csv-file-input"
        />
      </label>

      {text && (
        <>
          {kind === 'bank' && profiles.length > 0 && (
            <div className="mb-3">
              <label className="label">Saved bank profile</label>
              <select
                className="input"
                value={profileId || ''}
                onChange={(e) => {
                  const p = profiles.find((x) => x.id === Number(e.target.value));
                  if (p) applyProfile(p); else setProfileId(null);
                }}
                data-testid="csv-profile-select"
              >
                <option value="">New mapping…</option>
                {profiles.map((p) => <option key={p.id} value={p.id}>{p.bank_label}</option>)}
              </select>
            </div>
          )}

          <div className="card mb-3">
            <h3 className="font-bold text-sm mb-2">File format</h3>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Delimiter</label>
                <select className="input" value={mapping.delimiter} onChange={(e) => set('delimiter', e.target.value)} data-testid="map-delimiter">
                  <option value=";">Semicolon ;</option>
                  <option value=",">Comma ,</option>
                  <option value="	">Tab</option>
                </select>
              </div>
              <div>
                <label className="label">Decimal</label>
                <select className="input" value={mapping.decimal_sep} onChange={(e) => set('decimal_sep', e.target.value)} data-testid="map-decimal">
                  <option value=",">Comma (12,50)</option>
                  <option value=".">Dot (12.50)</option>
                </select>
              </div>
              <div>
                <label className="label">Thousands</label>
                <select className="input" value={mapping.thousands_sep} onChange={(e) => set('thousands_sep', e.target.value)}>
                  <option value=".">Dot (1.234)</option>
                  <option value=" ">Space (1 234)</option>
                  <option value="">None</option>
                </select>
              </div>
              <div>
                <label className="label">Date format</label>
                <input className="input" value={mapping.date_format} onChange={(e) => set('date_format', e.target.value)} data-testid="map-dateformat" />
              </div>
              <div>
                <label className="label">Encoding</label>
                <select className="input" value={mapping.encoding} onChange={(e) => set('encoding', e.target.value)}>
                  <option value="utf-8">UTF-8</option>
                  <option value="latin1">Latin-1</option>
                </select>
              </div>
              <div>
                <label className="label">Amount style</label>
                <select className="input" value={mapping.col_sign_mode} onChange={(e) => set('col_sign_mode', e.target.value)} data-testid="map-signmode">
                  <option value="signed">One signed column</option>
                  <option value="debit_credit">Debit + credit columns</option>
                </select>
              </div>
            </div>
            <label className="flex items-center gap-2 mt-3 text-sm">
              <input type="checkbox" className="w-5 h-5 accent-green-800" checked={mapping.has_header}
                onChange={(e) => set('has_header', e.target.checked)} />
              First row is a header
            </label>
          </div>

          <div className="card mb-3">
            <h3 className="font-bold text-sm mb-2">Columns</h3>
            <div className="grid grid-cols-2 gap-2">
              <ColPick label="Date" value={mapping.col_date} onChange={(v) => set('col_date', v)} options={colOptions} required testId="map-col-date" />
              {mapping.col_sign_mode === 'signed' ? (
                <ColPick label="Amount" value={mapping.col_amount} onChange={(v) => set('col_amount', v)} options={colOptions} required testId="map-col-amount" />
              ) : (
                <>
                  <ColPick label="Debit (money out)" value={mapping.col_debit} onChange={(v) => set('col_debit', v)} options={colOptions} testId="map-col-debit" />
                  <ColPick label="Credit (money in)" value={mapping.col_credit} onChange={(v) => set('col_credit', v)} options={colOptions} testId="map-col-credit" />
                </>
              )}
              <ColPick label="Counterparty" value={mapping.col_counterparty} onChange={(v) => set('col_counterparty', v)} options={colOptions} testId="map-col-counterparty" />
              <ColPick label="Description" value={mapping.col_description} onChange={(v) => set('col_description', v)} options={colOptions} testId="map-col-description" />
              <ColPick label="Counterparty account" value={mapping.col_counterparty_account} onChange={(v) => set('col_counterparty_account', v)} options={colOptions} />
              <ColPick label="Bank reference" value={mapping.col_bank_reference} onChange={(v) => set('col_bank_reference', v)} options={colOptions} />
              {kind === 'sheet' && (
                <ColPick label="Category (optional)" value={mapping.col_category} onChange={(v) => set('col_category', v)} options={colOptions} testId="map-col-category" />
              )}
            </div>
          </div>

          <ErrorBanner error={err} onDismiss={() => setErr(null)} />

          {preview && (
            <div className="card mb-3 overflow-x-auto">
              <h3 className="font-bold text-sm mb-2">
                Preview <span className="font-normal text-slate-500">({preview.total_rows} rows{preview.error_rows ? `, ${preview.error_rows} with problems` : ''})</span>
              </h3>
              <table className="w-full text-xs" data-testid="csv-preview-table">
                <thead>
                  <tr className="text-left text-slate-500">
                    <th className="py-1 pr-2">Date</th>
                    <th className="py-1 pr-2 text-right">Amount</th>
                    <th className="py-1 pr-2">Payee</th>
                    <th className="py-1">Description</th>
                    {kind === 'sheet' && <th className="py-1">Category</th>}
                  </tr>
                </thead>
                <tbody>
                  {preview.preview.map((r) => (
                    <tr key={r.line} className={`border-t border-slate-100 ${r.error ? 'bg-red-50' : ''}`} data-testid="csv-preview-row">
                      <td className="py-1 pr-2 whitespace-nowrap">{r.booking_date || '—'}</td>
                      <td className={`py-1 pr-2 text-right tabular-nums whitespace-nowrap ${r.amount_cents > 0 ? 'text-green-700' : ''}`}>
                        {r.amount_display || '—'}
                      </td>
                      <td className="py-1 pr-2">{r.counterparty}</td>
                      <td className="py-1">{r.description}</td>
                      {kind === 'sheet' && <td className="py-1">{r.category_name || ''}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.error_rows > 0 && (
                <p className="text-xs text-red-700 mt-2">
                  Rows with problems are skipped on import. Adjust the format above until the preview looks right.
                </p>
              )}
            </div>
          )}

          <div className="card mb-3">
            <div className="grid grid-cols-2 gap-2 mb-3">
              <div>
                <label className="label">Into account</label>
                <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)} data-testid="csv-account-select">
                  {boot.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
              {kind === 'bank' && (
                <div>
                  <label className="label">Bank label (for the saved profile)</label>
                  <input className="input" placeholder="e.g. KBC joint" value={bankLabel}
                    onChange={(e) => setBankLabel(e.target.value)} data-testid="csv-bank-label" />
                </div>
              )}
            </div>
            <button
              className="btn w-full"
              onClick={doImport}
              disabled={busy || !preview || preview.total_rows === 0 || !accountId}
              data-testid="csv-import-btn"
            >
              {busy ? 'Importing…' : `Import ${preview ? preview.total_rows - preview.error_rows : 0} transactions`}
            </button>
          </div>
        </>
      )}

      {result && (
        <div className="card !bg-green-50 !border-green-200 text-sm" data-testid="import-result">
          <p className="font-bold text-green-900">
            {result.imported} new, {result.duplicates} already present
            {result.skipped ? `, ${result.skipped} skipped` : ''}.
          </p>
          <p className="text-green-800">
            {result.auto_categorized} categorized automatically
            {result.uncategorized > 0
              ? ` — ${result.uncategorized} still need a category (Register → Uncategorized).`
              : '.'}
          </p>
        </div>
      )}
    </div>
  );
}

function ColPick({ label, value, onChange, options, required = false, testId }) {
  return (
    <div>
      <label className="label">{label}{required && ' *'}</label>
      <select
        className="input"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
        data-testid={testId}
      >
        <option value="">— not present —</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

// ---------------------------------------------------------------- Restock

function RestockImport() {
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);
  const [err, setErr] = useState(null);

  const onFile = async (e) => {
    const f = e.target.files?.[0];
    if (f) setText(await f.text());
  };

  const doImport = async () => {
    setErr(null);
    try {
      setResult(await rpc('importRestock', { text }));
    } catch (e) { setErr(e); }
  };

  return (
    <div>
      <p className="text-sm text-slate-600 mb-3">
        Import Restock's <span className="font-mono text-xs">restock_purchases</span> export.
        Grocery baskets are matched to bank transactions so you can see what was in
        the trolley — the bank amount stays the single source of truth, nothing is
        double-counted.
      </p>
      <label className="btn-secondary w-full mb-2 cursor-pointer">
        Choose export file…
        <input type="file" accept=".json,.csv,.txt" className="hidden" onChange={onFile} data-testid="restock-file-input" />
      </label>
      <textarea
        className="input h-32 text-xs font-mono mb-3"
        placeholder="…or paste the export here"
        value={text}
        onChange={(e) => setText(e.target.value)}
        data-testid="restock-text"
      />
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <button className="btn w-full" onClick={doImport} disabled={!text.trim()} data-testid="restock-import-btn">
        Import purchases
      </button>
      {result && (
        <div className="card !bg-green-50 !border-green-200 text-sm mt-3" data-testid="restock-result">
          <p className="font-bold text-green-900">{result.imported} new, {result.duplicates} already present.</p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Sync

function SyncImport({ initialText = '' }) {
  const { reload } = useApp();
  const [text, setText] = useState(initialText);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState(null);

  const debounced = useDebounced(text, 250);
  useEffect(() => {
    if (!debounced.trim()) { setPreview(null); return; }
    let cancelled = false;
    rpc('previewSyncBundle', { text: debounced })
      .then((p) => { if (!cancelled) { setPreview(p); setErr(null); } })
      .catch((e) => { if (!cancelled) { setPreview(null); setErr(e); } });
    return () => { cancelled = true; };
  }, [debounced]);

  const apply = async () => {
    setErr(null);
    try {
      const res = await rpc('applySyncBundle', { text });
      setResult(res);
      setPreview(null);
      await reload();
    } catch (e) { setErr(e); }
  };

  return (
    <div>
      <p className="text-sm text-slate-600 mb-3">
        Paste the sync message from your partner (or arrive here straight from the
        share sheet). Nothing is applied until you confirm.
      </p>
      <textarea
        className="input h-32 text-xs font-mono mb-3"
        placeholder="Ledger sync (from …): … LDGR1:…"
        value={text}
        onChange={(e) => { setText(e.target.value); setResult(null); }}
        data-testid="sync-paste"
      />
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {preview && (
        <div className="card mb-3 text-sm" data-testid="sync-preview">
          <p className="font-bold">
            From {preview.from_name}: {preview.new_transactions} new transactions, {preview.present_transactions} already present
          </p>
          <p className="text-slate-600 text-xs mt-1">
            {preview.accounts} accounts · {preview.categories} categories · {preview.rules} rules
            {preview.known_bundle && ' · bundle already imported (applying again changes nothing)'}
          </p>
          <button className="btn w-full mt-3" onClick={apply} data-testid="sync-apply-btn">Apply</button>
        </div>
      )}
      {result && (
        <div className="card !bg-green-50 !border-green-200 text-sm" data-testid="sync-result">
          <p className="font-bold text-green-900">
            {result.already_known
              ? 'This bundle was already imported — nothing changed.'
              : `Applied: ${result.new_transactions} new transactions from ${result.from_name}.`}
          </p>
          {!result.already_known && (
            <p className="text-green-800 text-xs mt-1">
              {result.new_accounts} new accounts · {result.new_categories} new categories · {result.new_rules} new rules
              {result.category_updates ? ` · ${result.category_updates} category updates` : ''}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
