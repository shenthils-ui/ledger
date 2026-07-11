// The ONE module that decides where API calls go. VITE_STANDALONE is defined
// statically in vite.config.js, so the dead branch is tree-shaken: the server
// build ships no sql.js/wasm, the standalone build ships no fetch path.

export async function rpc(method, args) {
  if (import.meta.env.VITE_STANDALONE) {
    const { getEngine } = await import('./engine/engine.js');
    const engine = await getEngine();
    return engine.call(method, args);
  } else {
    let res;
    try {
      res = await fetch(import.meta.env.BASE_URL + 'api/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, args }),
      });
    } catch (e) {
      const err = new Error('Cannot reach the Ledger server');
      err.unreachable = true;
      throw err;
    }
    let body = null;
    try { body = await res.json(); } catch { /* non-JSON error page */ }
    if (!res.ok) {
      throw new Error(body?.error || `Server error (${res.status})`);
    }
    return body.result;
  }
}
