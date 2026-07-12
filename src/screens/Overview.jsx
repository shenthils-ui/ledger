import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { rpc } from '../api.js';
import { useApp } from '../App.jsx';
import { Money, Modal, ErrorBanner, shareText } from '../components.jsx';
import { formatCents } from '../../shared/util.js';

export default function Overview() {
  const { boot } = useApp();
  const [ov, setOv] = useState(null);
  const [month, setMonth] = useState(null);
  const [err, setErr] = useState(null);
  const [shareModal, setShareModal] = useState(null);

  const load = useCallback(async (m) => {
    try {
      setOv(await rpc('monthlyOverview', m ? { month: m } : {}));
    } catch (e) { setErr(e); }
  }, []);
  useEffect(() => { load(month); }, [month, load]);

  const doShare = async () => {
    try {
      const bundle = await rpc('buildSyncBundle');
      const outcome = await shareText(bundle.text);
      setShareModal({ ...bundle, outcome });
    } catch (e) { setErr(e); }
  };

  if (!ov) return <div className="p-4 text-slate-500">Loading…</div>;

  const maxExpense = Math.max(...ov.expense_breakdown.map((r) => Math.abs(r.total_cents)), 1);

  return (
    <div className="p-4" data-testid="screen-overview">
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-xl font-bold">Overview</h1>
        <select
          className="input !w-auto"
          value={ov.month}
          onChange={(e) => setMonth(e.target.value)}
          data-testid="ov-month-select"
        >
          {(ov.months.length ? ov.months : [ov.month]).map((m) => (
            <option key={m} value={m}>{formatMonth(m)}</option>
          ))}
        </select>
      </div>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />

      <div className="grid grid-cols-3 gap-2 mb-4">
        <div className="card !p-3">
          <div className="label !mb-0.5">Income</div>
          <div className="font-bold text-green-700 tabular-nums" data-testid="ov-income">{formatCents(ov.income_cents)}</div>
        </div>
        <div className="card !p-3">
          <div className="label !mb-0.5">Spending</div>
          <div className="font-bold tabular-nums" data-testid="ov-expense">{formatCents(ov.expense_cents)}</div>
        </div>
        <div className="card !p-3">
          <div className="label !mb-0.5">Net</div>
          <div className={`font-bold tabular-nums ${ov.net_cents >= 0 ? 'text-green-700' : 'text-red-700'}`} data-testid="ov-net">
            {formatCents(ov.net_cents)}
          </div>
        </div>
      </div>

      {ov.uncategorized > 0 && (
        <Link
          to={`/register?month=${ov.month}&category=none`}
          className="card !p-3 mb-4 flex items-center justify-between !bg-amber-50 !border-amber-200"
          data-testid="ov-uncat"
        >
          <span className="text-sm font-semibold text-amber-900">
            {ov.uncategorized} uncategorized this month
          </span>
          <span className="text-amber-900 font-bold">Categorize →</span>
        </Link>
      )}

      <div className="card mb-4">
        <h2 className="font-bold mb-3">Spending by category</h2>
        {ov.expense_breakdown.length === 0 && (
          <p className="text-sm text-slate-500">No spending this month. Import a bank statement to get started.</p>
        )}
        <div className="space-y-2">
          {ov.expense_breakdown.map((r) => (
            <div key={r.category_id ?? 'none'} data-testid={`ov-cat-${(r.category_name || 'uncategorized').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>
              <div className="flex justify-between text-sm mb-0.5">
                <span className={r.category_name ? '' : 'italic text-slate-500'}>
                  {r.category_name || 'Uncategorized'} <span className="text-slate-400">({r.txn_count})</span>
                </span>
                <Money cents={r.total_cents} />
              </div>
              <div className="h-2 rounded bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded bg-green-700"
                  style={{ width: `${(Math.abs(r.total_cents) / maxExpense) * 100}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {ov.target_status.length > 0 && (
        <div className="card mb-4" data-testid="ov-targets">
          <h2 className="font-bold mb-3">Targets</h2>
          <div className="space-y-3">
            {ov.target_status.map((t) => {
              const pct = Math.min(100, (t.actual_cents / Math.max(t.target_cents, 1)) * 100);
              const over = t.over_cents > 0;
              return (
                <div key={t.category_id}>
                  <div className="flex justify-between text-sm mb-0.5">
                    <span>{t.category_name}</span>
                    <span className={`tabular-nums text-xs font-semibold ${over ? 'text-red-700' : 'text-green-700'}`}>
                      {formatCents(t.actual_cents)} / {formatCents(t.target_cents)}
                      {over ? ` (${formatCents(t.over_cents)} over)` : ' (under)'}
                    </span>
                  </div>
                  <div className="h-2 rounded bg-slate-100 overflow-hidden">
                    <div className={`h-full rounded ${over ? 'bg-red-600' : 'bg-green-700'}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {ov.income_breakdown.length > 0 && (
        <div className="card mb-4">
          <h2 className="font-bold mb-3">Income</h2>
          {ov.income_breakdown.map((r) => (
            <div key={r.category_id ?? 'none'} className="flex justify-between text-sm py-1">
              <span className={r.category_name ? '' : 'italic text-slate-500'}>{r.category_name || 'Uncategorized'}</span>
              <Money cents={r.total_cents} />
            </div>
          ))}
        </div>
      )}

      <button className="btn w-full mb-3" onClick={doShare} data-testid="share-sync-btn">
        Share sync with partner
      </button>

      <PeersFooter peers={boot.peers} />

      {shareModal && (
        <Modal title="Sync bundle ready" onClose={() => setShareModal(null)}>
          <p className="text-sm text-slate-600 mb-2">
            {shareModal.outcome === 'shared' && 'Sent via the share sheet.'}
            {shareModal.outcome === 'copied' && 'Copied to clipboard — paste it into WhatsApp to your partner.'}
            {shareModal.outcome === 'cancelled' && 'Share cancelled. You can copy the text below instead.'}
            {shareModal.outcome === 'manual' && 'Copy the text below and send it to your partner.'}
            {' '}It contains {shareModal.txn_count} transactions from the last 120 days.
          </p>
          <textarea
            readOnly
            className="input h-32 text-xs font-mono"
            value={shareModal.text}
            data-testid="sync-bundle-text"
            onFocus={(e) => e.target.select()}
          />
        </Modal>
      )}
    </div>
  );
}

function PeersFooter({ peers }) {
  if (!peers || peers.length === 0) return null;
  return (
    <div className="text-center text-xs text-slate-500 space-y-0.5" data-testid="peers-footer">
      {peers.map((p) => (
        <div key={p.device_id}>
          Last exchange with {p.name || p.device_id}: {daysAgo(p.last_exchange_at)}
        </div>
      ))}
    </div>
  );
}

function daysAgo(iso) {
  if (!iso) return 'never';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return '1 day ago';
  return `${days} days ago`;
}

function formatMonth(m) {
  const [y, mo] = m.split('-').map(Number);
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[mo - 1]} ${y}`;
}
