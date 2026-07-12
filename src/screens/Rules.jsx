import React, { useCallback, useEffect, useState } from 'react';
import { rpc } from '../api.js';
import { useApp } from '../App.jsx';
import { CategorySelect, ErrorBanner, Modal, parseUserAmount } from '../components.jsx';
import { formatCents } from '../../shared/util.js';

export default function RulesScreen() {
  const { boot, reload } = useApp();
  const [rules, setRules] = useState([]);
  const [targets, setTargets] = useState([]);
  const [err, setErr] = useState(null);
  const [addRuleOpen, setAddRuleOpen] = useState(false);
  const [addCatOpen, setAddCatOpen] = useState(false);
  const [addTargetOpen, setAddTargetOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setRules(await rpc('listRules'));
      setTargets(await rpc('listTargets'));
    } catch (e) { setErr(e); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const move = async (idx, dir) => {
    const order = rules.map((r) => r.id);
    const j = idx + dir;
    if (j < 0 || j >= order.length) return;
    [order[idx], order[j]] = [order[j], order[idx]];
    try {
      const res = await rpc('reorderRules', { ordered_ids: order });
      setRules(res.rules);
    } catch (e) { setErr(e); }
  };

  const removeRule = async (id) => {
    try {
      const res = await rpc('deleteRule', { id });
      setRules(res.rules);
    } catch (e) { setErr(e); }
  };

  const updateRule = async (id, patch) => {
    try {
      const res = await rpc('updateRule', { id, ...patch });
      setRules(res.rules);
    } catch (e) { setErr(e); }
  };

  const toggleArchive = async (cat) => {
    try {
      await rpc('updateCategory', { id: cat.id, archived: !cat.archived });
      await reload();
    } catch (e) { setErr(e); }
  };

  return (
    <div className="p-4" data-testid="screen-rules">
      <h1 className="text-xl font-bold mb-3">Categories & Rules</h1>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />

      <div className="card mb-4">
        <div className="flex justify-between items-center mb-2">
          <h2 className="font-bold">Rules</h2>
          <button className="btn !px-3 !py-1.5 text-xs" onClick={() => setAddRuleOpen(true)} data-testid="add-rule-btn">+ Rule</button>
        </div>
        <p className="text-xs text-slate-500 mb-3">
          Applied top to bottom; the first match wins. New payees always cost one
          tap the first time — coverage grows as recurring payees accumulate.
        </p>
        <div className="space-y-2">
          {rules.map((r, i) => (
            <div key={r.id} className="border border-slate-200 rounded-lg p-2.5" data-testid="rule-row">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-xs font-bold text-slate-400 w-5">{i + 1}.</span>
                <input
                  className="input !py-1.5 text-xs flex-1"
                  defaultValue={r.pattern}
                  onBlur={(e) => e.target.value !== r.pattern && updateRule(r.id, { pattern: e.target.value })}
                  data-testid="rule-pattern"
                />
                <button className="btn-secondary !px-2 !py-1 text-xs" onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
                <button className="btn-secondary !px-2 !py-1 text-xs" onClick={() => move(i, 1)} disabled={i === rules.length - 1}>↓</button>
                <button className="text-red-600 text-xs font-semibold px-1" onClick={() => removeRule(r.id)} data-testid="rule-delete">✕</button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <select className="input !py-1.5 text-xs" value={r.match_type} onChange={(e) => updateRule(r.id, { match_type: e.target.value })}>
                  <option value="contains">contains</option>
                  <option value="equals">equals</option>
                  <option value="regex">regex</option>
                </select>
                <select className="input !py-1.5 text-xs" value={r.match_field} onChange={(e) => updateRule(r.id, { match_field: e.target.value })}>
                  <option value="counterparty">payee</option>
                  <option value="description">description</option>
                  <option value="counterparty_account">counterparty account</option>
                </select>
                <select
                  className="input !py-1.5 text-xs"
                  value={r.category_id}
                  onChange={(e) => updateRule(r.id, { category_id: Number(e.target.value) })}
                >
                  {boot.categories.filter((c) => !c.archived).map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            </div>
          ))}
          {rules.length === 0 && <p className="text-sm text-slate-500">No rules yet. Categorizing a payee in the Register offers to create one.</p>}
        </div>
      </div>

      <div className="card mb-4">
        <div className="flex justify-between items-center mb-2">
          <h2 className="font-bold">Categories</h2>
          <button className="btn !px-3 !py-1.5 text-xs" onClick={() => setAddCatOpen(true)} data-testid="add-cat-btn">+ Category</button>
        </div>
        {['expense', 'income', 'transfer'].map((type) => (
          <div key={type} className="mb-2">
            <div className="label">{type}</div>
            <div className="flex flex-wrap gap-1.5">
              {boot.categories.filter((c) => c.type === type).map((c) => (
                <button
                  key={c.id}
                  className={`text-xs font-semibold rounded-full px-2.5 py-1.5 border ${c.archived
                    ? 'bg-slate-100 border-slate-200 text-slate-400 line-through'
                    : 'bg-white border-slate-300'}`}
                  onClick={() => toggleArchive(c)}
                  title={c.archived ? 'Tap to unarchive' : 'Tap to archive'}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>
        ))}
        <p className="text-xs text-slate-500">Tap a category to archive/unarchive it.</p>
      </div>

      <div className="card mb-4">
        <div className="flex justify-between items-center mb-2">
          <h2 className="font-bold">Monthly targets</h2>
          <button className="btn !px-3 !py-1.5 text-xs" onClick={() => setAddTargetOpen(true)} data-testid="add-target-btn">+ Target</button>
        </div>
        <p className="text-xs text-slate-500 mb-2">Optional spend targets per category. The overview shows actual vs target.</p>
        {targets.map((t) => (
          <div key={t.id} className="flex justify-between items-center py-1.5 border-t border-slate-100 text-sm" data-testid="target-row">
            <span>{t.category_name}{t.month ? ` (${t.month})` : ''}</span>
            <span className="flex items-center gap-3">
              <span className="tabular-nums">{formatCents(t.amount_cents)}</span>
              <button className="text-red-600 text-xs font-semibold" onClick={async () => setTargets(await rpc('deleteTarget', { id: t.id }))}>✕</button>
            </span>
          </div>
        ))}
        {targets.length === 0 && <p className="text-sm text-slate-500">No targets — that's fine, the overview works without them.</p>}
      </div>

      {addRuleOpen && (
        <AddRuleModal
          categories={boot.categories}
          onClose={() => setAddRuleOpen(false)}
          onDone={async () => { setAddRuleOpen(false); await load(); }}
        />
      )}
      {addCatOpen && (
        <AddCategoryModal
          onClose={() => setAddCatOpen(false)}
          onDone={async () => { setAddCatOpen(false); await reload(); }}
        />
      )}
      {addTargetOpen && (
        <AddTargetModal
          categories={boot.categories}
          onClose={() => setAddTargetOpen(false)}
          onDone={async () => { setAddTargetOpen(false); await load(); }}
        />
      )}
    </div>
  );
}

function AddRuleModal({ categories, onClose, onDone }) {
  const [pattern, setPattern] = useState('');
  const [matchType, setMatchType] = useState('contains');
  const [matchField, setMatchField] = useState('counterparty');
  const [categoryId, setCategoryId] = useState(null);
  const [err, setErr] = useState(null);
  const save = async () => {
    try {
      await rpc('addRule', { match_type: matchType, match_field: matchField, pattern, category_id: categoryId });
      await onDone();
    } catch (e) { setErr(e); }
  };
  return (
    <Modal title="New rule" onClose={onClose}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <label className="label">Pattern</label>
      <input className="input mb-3" value={pattern} onChange={(e) => setPattern(e.target.value)} data-testid="nr-pattern" />
      <div className="grid grid-cols-2 gap-2 mb-3">
        <div>
          <label className="label">Match</label>
          <select className="input" value={matchType} onChange={(e) => setMatchType(e.target.value)}>
            <option value="contains">contains</option>
            <option value="equals">equals</option>
            <option value="regex">regex</option>
          </select>
        </div>
        <div>
          <label className="label">Field</label>
          <select className="input" value={matchField} onChange={(e) => setMatchField(e.target.value)}>
            <option value="counterparty">payee</option>
            <option value="description">description</option>
            <option value="counterparty_account">counterparty account</option>
          </select>
        </div>
      </div>
      <label className="label">Category</label>
      <CategorySelect categories={categories} value={categoryId} onChange={setCategoryId} noneLabel="— pick —" testId="nr-category" />
      <button className="btn w-full mt-4" onClick={save} disabled={!pattern.trim() || categoryId == null} data-testid="nr-save">
        Create rule
      </button>
    </Modal>
  );
}

function AddCategoryModal({ onClose, onDone }) {
  const [name, setName] = useState('');
  const [type, setType] = useState('expense');
  const [err, setErr] = useState(null);
  const save = async () => {
    try {
      await rpc('addCategory', { name, type });
      await onDone();
    } catch (e) { setErr(e); }
  };
  return (
    <Modal title="New category" onClose={onClose}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <label className="label">Name</label>
      <input className="input mb-3" value={name} onChange={(e) => setName(e.target.value)} data-testid="nc-name" />
      <label className="label">Type</label>
      <select className="input mb-4" value={type} onChange={(e) => setType(e.target.value)} data-testid="nc-type">
        <option value="expense">Expense</option>
        <option value="income">Income</option>
        <option value="transfer">Transfer</option>
      </select>
      <button className="btn w-full" onClick={save} disabled={!name.trim()} data-testid="nc-save">Create category</button>
    </Modal>
  );
}

function AddTargetModal({ categories, onClose, onDone }) {
  const [categoryId, setCategoryId] = useState(null);
  const [amount, setAmount] = useState('');
  const [month, setMonth] = useState('');
  const [err, setErr] = useState(null);
  const save = async () => {
    const cents = parseUserAmount(amount);
    if (cents == null || cents <= 0) { setErr(new Error('Enter a positive amount like 400 or 400,00')); return; }
    try {
      await rpc('setTarget', { category_id: categoryId, month: month || null, amount_cents: cents });
      await onDone();
    } catch (e) { setErr(e); }
  };
  return (
    <Modal title="New target" onClose={onClose}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <label className="label">Category</label>
      <CategorySelect
        categories={categories.filter((c) => c.type === 'expense')}
        value={categoryId} onChange={setCategoryId} noneLabel="— pick —" testId="nt-category"
      />
      <label className="label mt-3">Monthly amount (EUR)</label>
      <input className="input mb-3" placeholder="400,00" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="nt-amount" />
      <label className="label">Only for one month (optional)</label>
      <input className="input mb-4" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
      <button className="btn w-full" onClick={save} disabled={categoryId == null} data-testid="nt-save">Save target</button>
    </Modal>
  );
}
