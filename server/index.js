// Ledger local server: Express + better-sqlite3, serving the built frontend
// and exposing ALL app logic through one small RPC endpoint. Listens on
// 0.0.0.0 so phones on the same Wi-Fi can reach it. No external calls, ever.

import express from 'express';
import Database from 'better-sqlite3';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { migrate } from '../shared/schema.js';
import { createApi } from '../shared/logic.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = parseInt(process.env.PORT || '8765', 10);
const DB_PATH = process.env.LEDGER_DB || path.join(ROOT, 'data', 'ledger.sqlite');
const DIST = process.env.LEDGER_DIST || path.join(ROOT, 'dist');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
migrate(db);
const api = createApi(db);

const app = express();
app.use(express.json({ limit: '64mb' }));

app.post('/api/rpc', (req, res) => {
  const { method, args } = req.body || {};
  try {
    const result = api.call(method, args);
    res.json({ result: result === undefined ? null : result });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.warn(`[ledger] Frontend build not found at ${DIST}. Run "npm run build" first.`);
}
app.use(express.static(DIST));
// SPA fallback for deep links; API 404s stay JSON
app.get(/^\/(?!api\/).*/, (_req, res) => {
  res.sendFile(path.join(DIST, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('  Ledger is running.');
  console.log(`  On this computer:  http://localhost:${PORT}`);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`  On your Wi-Fi:     http://${net.address}:${PORT}   (for phones on the same network)`);
      }
    }
  }
  console.log(`  Database file:     ${DB_PATH}`);
  console.log('');
});
