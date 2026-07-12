import React, { useEffect, useState } from 'react';
import { formatCents, parseAmountToCents } from '../shared/util.js';

export function Money({ cents, className = '' }) {
  const color = cents > 0 ? 'text-green-700' : cents < 0 ? 'text-slate-900' : 'text-slate-500';
  return (
    <span className={`tabular-nums whitespace-nowrap ${color} ${className}`}>
      {formatCents(cents)}
    </span>
  );
}

// Accepts "12,34", "-1.234,56", "12.34" — comma or dot decimals.
export function parseUserAmount(s) {
  const str = String(s || '').trim();
  if (!str) return null;
  if (str.includes(',')) return parseAmountToCents(str, ',', '.');
  return parseAmountToCents(str, '.', '');
}

export function Modal({ title, onClose, children, wide = false }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/40" onClick={onClose}>
      <div
        className={`bg-white w-full ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'} max-h-[90vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl p-4 shadow-xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-bold">{title}</h2>
          <button className="p-2 -m-2 text-slate-500 text-xl leading-none" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function CategorySelect({ categories, value, onChange, allowNone = true, noneLabel = '— none —', testId }) {
  const groups = [
    ['expense', 'Expenses'],
    ['income', 'Income'],
    ['transfer', 'Transfers'],
  ];
  return (
    <select
      className="input"
      value={value ?? ''}
      data-testid={testId}
      onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
    >
      {allowNone && <option value="">{noneLabel}</option>}
      {groups.map(([type, label]) => {
        const items = categories.filter((c) => c.type === type && !c.archived);
        if (items.length === 0) return null;
        return (
          <optgroup key={type} label={label}>
            {items.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}

export function useDebounced(value, ms) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function downloadText(filename, text, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function shareText(text) {
  if (navigator.share) {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'manual';
  }
}

export function ErrorBanner({ error, onDismiss }) {
  if (!error) return null;
  return (
    <div className="rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2 mb-3 flex justify-between items-start" data-testid="error-banner">
      <span>{String(error.message || error)}</span>
      {onDismiss && <button className="font-bold ml-2" onClick={onDismiss}>✕</button>}
    </div>
  );
}
