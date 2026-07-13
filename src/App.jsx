import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { rpc } from './api.js';
import { ErrorBanner } from './components.jsx';
import Overview from './screens/Overview.jsx';
import Register from './screens/Register.jsx';
import ImportScreen from './screens/Import.jsx';
import RulesScreen from './screens/Rules.jsx';
import Settings from './screens/Settings.jsx';

export const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

export default function App() {
  const [boot, setBoot] = useState(null);
  const [error, setError] = useState(null);
  const location = useLocation();

  // The router strips the trailing slash when navigating home, leaving the
  // URL at "/<repo>" — OUTSIDE the service worker scope "/<repo>/". Keep the
  // address canonical so offline reloads always hit the service worker.
  useEffect(() => {
    const base = import.meta.env.BASE_URL;
    if (base !== '/' && window.location.pathname + '/' === base) {
      window.history.replaceState(null, '', base + window.location.search + window.location.hash);
    }
  }, [location]);

  const reload = useCallback(async () => {
    try {
      setError(null);
      setBoot(await rpc('getBootstrap'));
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  if (error) return <BootError error={error} onRetry={reload} />;
  if (!boot) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500" data-testid="loading">
        Loading Ledger…
      </div>
    );
  }
  if (!boot.device_name) return <FirstLaunchName onDone={reload} />;
  if (boot.accounts.length === 0) return <FirstLaunchAccount onDone={reload} />;

  return (
    <AppCtx.Provider value={{ boot, reload }}>
      <div className="min-h-screen pb-20 max-w-3xl mx-auto" data-testid="app-ready">
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/register" element={<Register />} />
          <Route path="/import" element={<ImportScreen />} />
          <Route path="/share" element={<ImportScreen shareTarget />} />
          <Route path="/rules" element={<RulesScreen />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Overview />} />
        </Routes>
        <Nav />
      </div>
    </AppCtx.Provider>
  );
}

function Nav() {
  const tabs = [
    ['/', 'Overview', '📊'],
    ['/register', 'Register', '📒'],
    ['/import', 'Import', '📥'],
    ['/rules', 'Rules', '🏷️'],
    ['/settings', 'Settings', '⚙️'],
  ];
  return (
    <nav className="fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 z-30">
      <div className="max-w-3xl mx-auto grid grid-cols-5">
        {tabs.map(([to, label, icon]) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            data-testid={`nav-${label.toLowerCase()}`}
            className={({ isActive }) =>
              `flex flex-col items-center py-2.5 text-[11px] font-semibold ${isActive ? 'text-green-800' : 'text-slate-500'}`}
          >
            <span className="text-lg leading-none mb-0.5">{icon}</span>
            {label}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

function BootError({ error, onRetry }) {
  const unreachable = !!error.unreachable;
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="card max-w-md text-center" data-testid={unreachable ? 'server-unreachable' : 'boot-error'}>
        <div className="text-4xl mb-3">{unreachable ? '📡' : '😵'}</div>
        <h1 className="text-lg font-bold mb-2">
          {unreachable ? "Can't reach the Ledger server" : 'Ledger failed to start'}
        </h1>
        <p className="text-sm text-slate-600 mb-4">
          {unreachable
            ? 'The app is running but the server on your computer is not answering. Check that start.bat is running and that you are on the same Wi-Fi, then try again.'
            : `Something went wrong while opening your data: ${error.message || error}. Reloading usually fixes it. Your data is safe.`}
        </p>
        <button className="btn w-full" onClick={onRetry} data-testid="retry-btn">Try again</button>
      </div>
    </div>
  );
}

function FirstLaunchName({ onDone }) {
  const [name, setName] = useState('');
  const [err, setErr] = useState(null);
  const save = async () => {
    if (!name.trim()) return;
    try {
      await rpc('setDeviceName', { name: name.trim() });
      onDone();
    } catch (e) { setErr(e); }
  };
  const restore = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    e.target.value = '';
    try {
      await rpc('importBackup', { backup: await f.text() });
      onDone();
    } catch (er) { setErr(er); }
  };
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="card w-full max-w-md">
        <h1 className="text-xl font-bold mb-1">Welcome to Ledger</h1>
        <p className="text-sm text-slate-600 mb-4">
          Your budget lives only on this device. First, give this device a name —
          it identifies you when syncing with your partner's phone.
        </p>
        {err && <ErrorBanner error={err} onDismiss={() => setErr(null)} />}
        <label className="label" htmlFor="fl-name">Device name</label>
        <input
          id="fl-name" className="input mb-4" placeholder="e.g. Anna's phone"
          value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
          data-testid="fl-name-input"
        />
        <button className="btn w-full" onClick={save} disabled={!name.trim()} data-testid="fl-name-save">
          Continue
        </button>
        <div className="text-center mt-4 pt-4 border-t border-slate-100">
          <label className="text-sm font-semibold text-green-800 cursor-pointer">
            Replacing a device? Restore from a backup file instead
            <input type="file" accept=".json,application/json" className="hidden" onChange={restore} data-testid="fl-restore-file" />
          </label>
        </div>
      </div>
    </div>
  );
}

function FirstLaunchAccount({ onDone }) {
  const [name, setName] = useState('');
  const [owner, setOwner] = useState('joint');
  const [kind, setKind] = useState('checking');
  const [err, setErr] = useState(null);
  const save = async () => {
    if (!name.trim()) return;
    try {
      await rpc('addAccount', { name: name.trim(), owner_label: owner.trim(), kind });
      onDone();
    } catch (e) { setErr(e); }
  };
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="card w-full max-w-md">
        <h1 className="text-xl font-bold mb-1">Add your first account</h1>
        <p className="text-sm text-slate-600 mb-4">
          Bank statements are imported into an account. You need at least one —
          you can add more later in Settings.
        </p>
        {err && <ErrorBanner error={err} onDismiss={() => setErr(null)} />}
        <label className="label">Account name</label>
        <input className="input mb-3" placeholder="e.g. Joint current account"
          value={name} onChange={(e) => setName(e.target.value)} data-testid="fl-acc-name" />
        <label className="label">Owner label</label>
        <input className="input mb-3" placeholder='e.g. "me", "partner", "joint"'
          value={owner} onChange={(e) => setOwner(e.target.value)} data-testid="fl-acc-owner" />
        <label className="label">Kind</label>
        <select className="input mb-4" value={kind} onChange={(e) => setKind(e.target.value)} data-testid="fl-acc-kind">
          <option value="checking">Checking</option>
          <option value="savings">Savings</option>
          <option value="joint">Joint</option>
          <option value="cash">Cash</option>
        </select>
        <button className="btn w-full" onClick={save} disabled={!name.trim()} data-testid="fl-acc-save">
          Create account
        </button>
      </div>
    </div>
  );
}
