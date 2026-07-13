import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { rpc } from '../api.js';
import { useApp } from '../App.jsx';
import { Money, Modal, CategorySelect, ErrorBanner, useDebounced, parseUserAmount, downloadText } from '../components.jsx';
import { normalizeText, todayIso, formatCents } from '../../shared/util.js';

export default function Register() {
  const { boot, reload } = useApp();
  const [params] = useSearchParams();
  const [filters, setFilters] = useState(() => ({
    account_id: '',
    owner_label: '',
    category_id: params.get('category') || '',
    month: params.get('month') || '',
    search: '',
  }));
  const [data, setData] = useState({ rows: [], total: 0 });
  const [selected, setSelected] = useState(() => new Set());
  const [err, setErr] = useState(null);
  const [catModal, setCatModal] = useState(null); // {txn_ids, payee}
  const [manualOpen, setManualOpen] = useState(false);
  const [expandedBasket, setExpandedBasket] = useState(null); // {txn_id, items, match}

  const debouncedSearch = useDebounced(filters.search, 250);
  const [limit, setLimit] = useState(500);

  const load = useCallback(async () => {
    try {
      const f = { limit };
      if (filters.account_id) f.account_id = Number(filters.account_id);
      if (filters.owner_label) f.owner_label = filters.owner_label;
      if (filters.category_id) f.category_id = filters.category_id === 'none' ? 'none' : Number(filters.category_id);
      if (filters.month) f.month = filters.month;
      if (debouncedSearch) f.search = debouncedSearch;
      setData(await rpc('queryTransactions', f));
    } catch (e) { setErr(e); }
  }, [filters.account_id, filters.owner_label, filters.category_id, filters.month, debouncedSearch, limit]);

  useEffect(() => { load(); }, [load]);

  // a changed filter invalidates the selection (rows may no longer be visible)
  useEffect(() => {
    setSelected(new Set());
    setLimit(500);
  }, [filters.account_id, filters.owner_label, filters.category_id, filters.month, debouncedSearch]);

  const owners = useMemo(
    () => [...new Set(boot.accounts.map((a) => a.owner_label).filter(Boolean))],
    [boot.accounts],
  );

  const toggleSelect = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const openCategorize = (txnIds) => {
    const first = data.rows.find((t) => t.txn_id === txnIds[0]);
    setCatModal({ txn_ids: txnIds, payee: first ? first.counterparty : '' });
  };

  const markTransfer = async () => {
    try {
      await rpc('markTransfer', { txn_ids: [...selected] });
      setSelected(new Set());
      await load();
    } catch (e) { setErr(e); }
  };

  const exportCsv = async () => {
    try {
      const f = {};
      if (filters.account_id) f.account_id = Number(filters.account_id);
      if (filters.owner_label) f.owner_label = filters.owner_label;
      if (filters.category_id) f.category_id = filters.category_id === 'none' ? 'none' : Number(filters.category_id);
      if (filters.month) f.month = filters.month;
      if (debouncedSearch) f.search = debouncedSearch;
      const res = await rpc('exportRegisterCsv', f);
      downloadText(`ledger-register-${todayIso()}.csv`, res.csv, 'text/csv');
    } catch (e) { setErr(e); }
  };

  const toggleBasket = async (txn) => {
    if (expandedBasket?.txn_id === txn.txn_id) { setExpandedBasket(null); return; }
    try {
      const items = await rpc('getGroceryBasket', { store: txn.grocery_match.store, date: txn.grocery_match.date });
      setExpandedBasket({ txn_id: txn.txn_id, items, match: txn.grocery_match });
    } catch (e) { setErr(e); }
  };

  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="p-4" data-testid="screen-register">
      <div className="flex items-center justify-between mb-3">
        <h1 className="text-xl font-bold">Register</h1>
        <div className="flex gap-2">
          <button className="btn-secondary !px-3 !py-2 text-xs" onClick={exportCsv} data-testid="register-export-csv">CSV</button>
          <button className="btn !px-3 !py-2" onClick={() => setManualOpen(true)} data-testid="manual-add-btn">+ Add</button>
        </div>
      </div>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />

      <div className="grid grid-cols-2 gap-2 mb-3">
        <select className="input" value={filters.account_id} onChange={set('account_id')} data-testid="flt-account">
          <option value="">All accounts</option>
          {boot.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <select className="input" value={filters.owner_label} onChange={set('owner_label')} data-testid="flt-owner">
          <option value="">All owners</option>
          {owners.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <select className="input" value={filters.category_id} onChange={set('category_id')} data-testid="flt-category">
          <option value="">All categories</option>
          <option value="none">Uncategorized</option>
          {boot.categories.filter((c) => !c.archived).map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <input className="input" type="month" value={filters.month} onChange={set('month')} data-testid="flt-month" />
        <input
          className="input col-span-2" placeholder="Search payee or description…"
          value={filters.search} onChange={set('search')} data-testid="flt-search"
        />
      </div>

      <div className="text-xs text-slate-500 mb-2">{data.total} transactions</div>

      <div className="space-y-1.5">
        {data.rows.map((t) => (
          <React.Fragment key={t.txn_id}>
            <div
              className={`card !p-3 flex items-center gap-3 ${t.is_transfer ? 'opacity-60' : ''}`}
              data-testid="txn-row"
              data-txnid={t.txn_id}
              data-payee={t.counterparty}
            >
              <input
                type="checkbox"
                className="w-5 h-5 shrink-0 accent-green-800"
                checked={selected.has(t.txn_id)}
                onChange={() => toggleSelect(t.txn_id)}
                data-testid="txn-select"
              />
              <div className="min-w-0 flex-1">
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-sm truncate">{t.counterparty || '(no payee)'}</span>
                  <Money cents={t.amount_cents} className="text-sm font-semibold" />
                </div>
                <div className="flex justify-between gap-2 text-xs text-slate-500">
                  <span className="truncate">{t.booking_date} · {t.account_name}{t.description ? ` · ${t.description}` : ''}</span>
                </div>
                <div className="mt-1 flex items-center gap-2 flex-wrap">
                  <button
                    className={`text-xs font-semibold rounded-full px-2.5 py-1 border ${t.category_name
                      ? 'bg-green-50 border-green-200 text-green-900'
                      : 'bg-amber-50 border-amber-300 text-amber-900'}`}
                    onClick={() => openCategorize([t.txn_id])}
                    data-testid="txn-cat-btn"
                  >
                    {t.category_name || 'Tap to categorize'}
                  </button>
                  {t.is_transfer === 1 && (
                    <span className="text-[10px] uppercase font-bold text-slate-400">transfer</span>
                  )}
                  {t.grocery_match && (
                    <button
                      className="text-xs font-semibold rounded-full px-2.5 py-1 border bg-lime-50 border-lime-300 text-lime-900"
                      onClick={() => toggleBasket(t)}
                      data-testid="basket-toggle"
                    >
                      🧺 {t.grocery_match.item_count} items
                    </button>
                  )}
                </div>
              </div>
            </div>
            {expandedBasket?.txn_id === t.txn_id && (
              <div className="card !p-3 ml-8 !bg-lime-50/50" data-testid="basket-panel">
                <div className="text-xs font-semibold text-slate-600 mb-1">
                  {expandedBasket.match.store} basket on {expandedBasket.match.date} — total {formatCents(expandedBasket.match.total_cents)}
                  <span className="font-normal"> (details only; the bank amount above is what counts)</span>
                </div>
                <table className="w-full text-xs">
                  <tbody>
                    {expandedBasket.items.map((it, i) => (
                      <tr key={i} className="border-t border-lime-100">
                        <td className="py-1">{it.item_name}{it.qty ? ` × ${it.qty}${it.unit ? ' ' + it.unit : ''}` : ''}</td>
                        <td className="py-1 text-slate-500">{it.item_category || ''}</td>
                        <td className="py-1 text-right tabular-nums">{formatCents(it.price_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </React.Fragment>
        ))}
        {data.rows.length === 0 && (
          <div className="card text-sm text-slate-500 text-center py-8">
            No transactions match. Import a bank statement on the Import tab.
          </div>
        )}
        {data.rows.length < data.total && (
          <button
            className="btn-secondary w-full"
            onClick={() => setLimit((l) => l + 500)}
            data-testid="load-more-btn"
          >
            Show more ({data.total - data.rows.length} remaining)
          </button>
        )}
      </div>

      {selected.size > 0 && (
        <div className="fixed bottom-16 inset-x-0 z-30">
          <div className="max-w-3xl mx-auto p-3">
            <div className="card !bg-slate-900 !border-slate-900 text-white flex items-center gap-2 !p-3">
              <span className="text-sm font-semibold flex-1">{selected.size} selected</span>
              <button className="btn-secondary !py-2 text-xs" onClick={() => openCategorize([...selected])} data-testid="bulk-cat-btn">
                Categorize
              </button>
              <button className="btn-secondary !py-2 text-xs" onClick={markTransfer} data-testid="bulk-transfer-btn">
                Mark transfer
              </button>
              <button className="text-slate-300 text-xs" onClick={() => setSelected(new Set())}>Clear</button>
            </div>
          </div>
        </div>
      )}

      {catModal && (
        <CategorizeModal
          modal={catModal}
          categories={boot.categories}
          onClose={() => setCatModal(null)}
          onDone={async () => { setCatModal(null); setSelected(new Set()); await load(); await reload(); }}
          onError={setErr}
        />
      )}
      {manualOpen && (
        <ManualAddModal
          accounts={boot.accounts}
          categories={boot.categories}
          onClose={() => setManualOpen(false)}
          onDone={async () => { setManualOpen(false); await load(); }}
        />
      )}
    </div>
  );
}

function CategorizeModal({ modal, categories, onClose, onDone, onError }) {
  const [categoryId, setCategoryId] = useState(null);
  const [makeRule, setMakeRule] = useState(true);
  const [pattern, setPattern] = useState(normalizeText(modal.payee));
  const [busy, setBusy] = useState(false);

  const apply = async () => {
    if (categoryId == null) return;
    setBusy(true);
    try {
      await rpc('setTxnCategory', {
        txn_ids: modal.txn_ids,
        category_id: categoryId,
        create_rule: makeRule && pattern.trim()
          ? { match_type: 'contains', match_field: 'counterparty', pattern: pattern.trim() }
          : null,
      });
      await onDone();
    } catch (e) {
      onError(e);
      setBusy(false);
    }
  };

  return (
    <Modal title={modal.txn_ids.length > 1 ? `Categorize ${modal.txn_ids.length} transactions` : 'Categorize'} onClose={onClose}>
      <label className="label">Category</label>
      <CategorySelect
        categories={categories}
        value={categoryId}
        onChange={setCategoryId}
        noneLabel="— pick a category —"
        testId="catpick-select"
      />
      <label className="flex items-center gap-2 mt-4 text-sm">
        <input
          type="checkbox" className="w-5 h-5 accent-green-800"
          checked={makeRule} onChange={(e) => setMakeRule(e.target.checked)}
          data-testid="catpick-rule-check"
        />
        Always use this category when the payee contains…
      </label>
      {makeRule && (
        <input
          className="input mt-2" value={pattern}
          onChange={(e) => setPattern(e.target.value)}
          data-testid="catpick-rule-pattern"
        />
      )}
      <button className="btn w-full mt-4" onClick={apply} disabled={categoryId == null || busy} data-testid="catpick-apply">
        Apply
      </button>
    </Modal>
  );
}

function ManualAddModal({ accounts, categories, onClose, onDone }) {
  const [form, setForm] = useState({
    account_id: accounts[0]?.id || '',
    booking_date: todayIso(),
    amount: '',
    counterparty: '',
    description: '',
    category_id: null,
  });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async () => {
    const cents = parseUserAmount(form.amount);
    if (cents == null || cents === 0) { setErr(new Error('Enter an amount like -12,50 (negative = money out)')); return; }
    try {
      await rpc('addManualTransaction', {
        account_id: Number(form.account_id),
        booking_date: form.booking_date,
        amount_cents: cents,
        counterparty: form.counterparty,
        description: form.description,
        category_id: form.category_id,
      });
      await onDone();
    } catch (e) { setErr(e); }
  };

  return (
    <Modal title="Add transaction" onClose={onClose}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <p className="text-xs text-slate-500 mb-3">For cash or corrections — the normal way in is a CSV import.</p>
      <label className="label">Account</label>
      <select className="input mb-3" value={form.account_id} onChange={set('account_id')} data-testid="ma-account">
        {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      <label className="label">Date</label>
      <input type="date" className="input mb-3" value={form.booking_date} onChange={set('booking_date')} data-testid="ma-date" />
      <label className="label">Amount (EUR, negative = money out)</label>
      <input className="input mb-3" placeholder="-12,50" inputMode="decimal" value={form.amount} onChange={set('amount')} data-testid="ma-amount" />
      <label className="label">Payee</label>
      <input className="input mb-3" value={form.counterparty} onChange={set('counterparty')} data-testid="ma-payee" />
      <label className="label">Description</label>
      <input className="input mb-3" value={form.description} onChange={set('description')} data-testid="ma-desc" />
      <label className="label">Category (optional — rules run if empty)</label>
      <CategorySelect
        categories={categories}
        value={form.category_id}
        onChange={(v) => setForm((f) => ({ ...f, category_id: v }))}
        noneLabel="— let rules decide —"
        testId="ma-category"
      />
      <button className="btn w-full mt-4" onClick={save} data-testid="ma-save">Save transaction</button>
    </Modal>
  );
}
