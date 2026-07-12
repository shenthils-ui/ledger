import React, { useEffect, useRef, useState } from 'react';
import { rpc } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Modal, downloadText, shareText } from '../components.jsx';
import { todayIso } from '../../shared/util.js';

export default function Settings() {
  const { boot, reload } = useApp();
  const [deviceName, setDeviceName] = useState(boot.device_name || '');
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const [accModal, setAccModal] = useState(null); // null | {} | account
  const [profiles, setProfiles] = useState([]);
  const [confirmReset, setConfirmReset] = useState(false);
  const [shareModal, setShareModal] = useState(null);
  const backupRef = useRef(null);

  useEffect(() => {
    rpc('listProfiles').then(setProfiles).catch(() => {});
  }, []);

  const flash = (m) => { setMsg(m); setTimeout(() => setMsg(null), 4000); };

  const saveName = async () => {
    try {
      await rpc('setDeviceName', { name: deviceName });
      await reload();
      flash('Device name saved.');
    } catch (e) { setErr(e); }
  };

  const doShare = async () => {
    try {
      const bundle = await rpc('buildSyncBundle');
      const outcome = await shareText(bundle.text);
      setShareModal({ ...bundle, outcome });
    } catch (e) { setErr(e); }
  };

  const exportBackup = async () => {
    try {
      const backup = await rpc('exportBackup');
      downloadText(`ledger-backup-${todayIso()}.json`, JSON.stringify(backup), 'application/json');
      flash('Backup downloaded.');
    } catch (e) { setErr(e); }
  };

  const importBackup = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    e.target.value = '';
    if (!window.confirm('Importing a backup REPLACES everything on this device with the backup contents. Continue?')) return;
    try {
      const text = await f.text();
      await rpc('importBackup', { backup: text });
      await reload();
      flash('Backup imported — all data replaced.');
    } catch (er) { setErr(er); }
  };

  const exportCsv = async () => {
    try {
      const res = await rpc('exportRegisterCsv', {});
      downloadText(`ledger-register-${todayIso()}.csv`, res.csv, 'text/csv');
      flash(`Exported ${res.row_count} transactions.`);
    } catch (e) { setErr(e); }
  };

  const resetAll = async () => {
    try {
      await rpc('resetAll');
      setConfirmReset(false);
      await reload();
    } catch (e) { setErr(e); }
  };

  return (
    <div className="p-4" data-testid="screen-settings">
      <h1 className="text-xl font-bold mb-3">Settings</h1>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {msg && <div className="rounded-lg bg-green-50 border border-green-200 text-green-900 text-sm px-3 py-2 mb-3" data-testid="settings-msg">{msg}</div>}

      <div className="card mb-4">
        <h2 className="font-bold mb-2">This device</h2>
        <label className="label">Device name (shown to your partner when syncing)</label>
        <div className="flex gap-2">
          <input className="input" value={deviceName} onChange={(e) => setDeviceName(e.target.value)} data-testid="device-name-input" />
          <button className="btn" onClick={saveName} data-testid="device-name-save">Save</button>
        </div>
        <p className="text-xs text-slate-400 mt-2">Device ID: <span className="font-mono">{boot.device_id}</span></p>
      </div>

      <div className="card mb-4">
        <div className="flex justify-between items-center mb-2">
          <h2 className="font-bold">Accounts</h2>
          <button className="btn !px-3 !py-1.5 text-xs" onClick={() => setAccModal({})} data-testid="add-account-btn">+ Account</button>
        </div>
        {boot.accounts.map((a) => (
          <button
            key={a.id}
            className="w-full flex justify-between items-center py-2 border-t border-slate-100 text-sm text-left"
            onClick={() => setAccModal(a)}
            data-testid="account-row"
          >
            <span className="font-semibold">{a.name}</span>
            <span className="text-slate-500 text-xs">{a.owner_label || '—'} · {a.kind}</span>
          </button>
        ))}
      </div>

      <div className="card mb-4">
        <h2 className="font-bold mb-2">Sync</h2>
        <button className="btn w-full mb-2" onClick={doShare} data-testid="settings-share-sync">Share sync with partner</button>
        <p className="text-xs text-slate-500">
          Sends recent transactions, categories and rules as a text message through
          your messaging app. The message travels inside the chat and stays in both
          phones' chat history — see the README privacy note.
        </p>
      </div>

      <div className="card mb-4">
        <h2 className="font-bold mb-2">Backup & export</h2>
        <div className="grid grid-cols-1 gap-2">
          <button className="btn-secondary" onClick={exportBackup} data-testid="export-backup">Download full backup (JSON)</button>
          <label className="btn-secondary cursor-pointer">
            Import full backup (replaces everything)
            <input ref={backupRef} type="file" accept=".json,application/json" className="hidden" onChange={importBackup} data-testid="import-backup-file" />
          </label>
          <button className="btn-secondary" onClick={exportCsv} data-testid="settings-export-csv">Export register as CSV</button>
        </div>
      </div>

      {profiles.length > 0 && (
        <div className="card mb-4">
          <h2 className="font-bold mb-2">Saved import profiles</h2>
          {profiles.map((p) => (
            <div key={p.id} className="flex justify-between items-center py-1.5 border-t border-slate-100 text-sm">
              <span>{p.bank_label} <span className="text-xs text-slate-400">({p.delimiter === ';' ? 'semicolon' : p.delimiter === ',' ? 'comma' : 'tab'}, {p.date_format})</span></span>
              <button
                className="text-red-600 text-xs font-semibold"
                onClick={async () => setProfiles(await rpc('deleteProfile', { id: p.id }))}
              >✕</button>
            </div>
          ))}
        </div>
      )}

      <div className="card mb-4 !border-red-200">
        <h2 className="font-bold mb-2 text-red-800">Danger zone</h2>
        <button className="btn-danger w-full" onClick={() => setConfirmReset(true)} data-testid="reset-all-btn">
          Reset all data on this device
        </button>
      </div>

      {accModal && (
        <AccountModal
          account={accModal.id ? accModal : null}
          onClose={() => setAccModal(null)}
          onDone={async () => { setAccModal(null); await reload(); }}
        />
      )}

      {confirmReset && (
        <Modal title="Really delete everything?" onClose={() => setConfirmReset(false)}>
          <p className="text-sm text-slate-600 mb-4">
            This wipes every transaction, account, rule and setting on THIS device.
            There is no undo. Export a backup first if in doubt.
          </p>
          <button className="btn-danger w-full mb-2" onClick={resetAll} data-testid="reset-all-confirm">Yes, delete everything</button>
          <button className="btn-secondary w-full" onClick={() => setConfirmReset(false)}>Cancel</button>
        </Modal>
      )}

      {shareModal && (
        <Modal title="Sync bundle ready" onClose={() => setShareModal(null)}>
          <p className="text-sm text-slate-600 mb-2">
            {shareModal.outcome === 'shared' && 'Sent via the share sheet.'}
            {shareModal.outcome === 'copied' && 'Copied to clipboard — paste it into WhatsApp to your partner.'}
            {shareModal.outcome === 'cancelled' && 'Share cancelled. You can copy the text below instead.'}
            {shareModal.outcome === 'manual' && 'Copy the text below and send it to your partner.'}
          </p>
          <textarea readOnly className="input h-32 text-xs font-mono" value={shareModal.text} data-testid="sync-bundle-text" onFocus={(e) => e.target.select()} />
        </Modal>
      )}
    </div>
  );
}

function AccountModal({ account, onClose, onDone }) {
  const [name, setName] = useState(account?.name || '');
  const [owner, setOwner] = useState(account?.owner_label || '');
  const [kind, setKind] = useState(account?.kind || 'checking');
  const [err, setErr] = useState(null);

  const save = async () => {
    try {
      if (account) await rpc('updateAccount', { id: account.id, name, owner_label: owner, kind });
      else await rpc('addAccount', { name, owner_label: owner, kind });
      await onDone();
    } catch (e) { setErr(e); }
  };
  const remove = async () => {
    try {
      await rpc('deleteAccount', { id: account.id });
      await onDone();
    } catch (e) { setErr(e); }
  };

  return (
    <Modal title={account ? 'Edit account' : 'New account'} onClose={onClose}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <label className="label">Name</label>
      <input className="input mb-3" value={name} onChange={(e) => setName(e.target.value)} data-testid="acc-name" />
      <label className="label">Owner label (free text: "me", "partner", "joint"…)</label>
      <input className="input mb-3" value={owner} onChange={(e) => setOwner(e.target.value)} data-testid="acc-owner" />
      <label className="label">Kind</label>
      <select className="input mb-4" value={kind} onChange={(e) => setKind(e.target.value)} data-testid="acc-kind">
        <option value="checking">Checking</option>
        <option value="savings">Savings</option>
        <option value="joint">Joint</option>
        <option value="cash">Cash</option>
      </select>
      <button className="btn w-full" onClick={save} disabled={!name.trim()} data-testid="acc-save">Save</button>
      {account && (
        <button className="btn-danger w-full mt-2" onClick={remove} data-testid="acc-delete">
          Delete (only possible while unused)
        </button>
      )}
    </Modal>
  );
}
