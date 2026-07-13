// Pure helpers shared by both builds. No DB access, no environment-specific
// APIs except where explicitly guarded (base64url works in Node and browsers).

// ---------- text normalization (rule matching + fingerprints) ----------
// lowercase, trim, collapse whitespace, strip diacritics
export function normalizeText(s) {
  if (s == null) return '';
  return String(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

// ---------- stable string hash (fingerprints, keys) ----------
// cyrb53: fast, deterministic 53-bit hash, identical in Node and browsers.
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

export function stableHash(...parts) {
  const joined = parts.map((p) => (p == null ? '' : String(p))).join('');
  // two passes with different seeds -> 106 bits, collision-safe at family scale
  return cyrb53(joined, 1).toString(36) + cyrb53(joined, 2).toString(36);
}

// Stable cross-device account identity: hash of owner_label + name.
export function accountKey(ownerLabel, name) {
  return 'acc-' + stableHash(normalizeText(ownerLabel), normalizeText(name));
}

// ---------- money: integer cents only, never floats ----------
// Parse a localized decimal string into integer cents, string-wise.
export function parseAmountToCents(raw, decimalSep = ',', thousandsSep = '.') {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (s === '') return null;
  // strip currency symbols and stray spaces
  s = s.replace(/[€$£]|EUR/gi, '').trim();
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1).trim(); }
  if (s.startsWith('-')) { sign = -1; s = s.slice(1).trim(); }
  else if (s.startsWith('+')) { s = s.slice(1).trim(); }
  if (thousandsSep === ' ') s = s.replace(/\s/g, '');
  else if (thousandsSep) {
    // Guard against a mis-configured separator silently inflating amounts
    // 100x (e.g. "12.50" read with dot-thousands -> 1250). A thousands
    // separator must group digits in threes; anything else is an error the
    // preview should surface, not a number to swallow.
    if (s.includes(thousandsSep)) {
      const intCandidate = decimalSep && s.includes(decimalSep)
        ? s.slice(0, s.lastIndexOf(decimalSep))
        : s;
      const sep = escapeRegex(thousandsSep);
      if (!new RegExp(`^\\d{1,3}(${sep}\\d{3})*$`).test(intCandidate)) return null;
    }
    s = s.split(thousandsSep).join('');
  } else s = s.replace(/\s/g, '');
  let intPart = s;
  let fracPart = '';
  if (decimalSep && s.includes(decimalSep)) {
    const idx = s.lastIndexOf(decimalSep);
    intPart = s.slice(0, idx);
    fracPart = s.slice(idx + 1);
  }
  intPart = intPart.replace(/\s/g, '') || '0';
  if (!/^\d+$/.test(intPart)) return null;
  if (fracPart !== '' && !/^\d{1,2}$/.test(fracPart)) return null;
  fracPart = (fracPart + '00').slice(0, 2);
  const cents = parseInt(intPart, 10) * 100 + parseInt(fracPart || '0', 10);
  if (!Number.isSafeInteger(cents)) return null;
  return sign * cents;
}

// Format integer cents as European-style EUR, e.g. -8734 -> "-87,34 €"
export function formatCents(cents, { withSymbol = true } = {}) {
  if (cents == null) return '';
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const intPart = String(Math.trunc(abs / 100));
  const frac = String(abs % 100).padStart(2, '0');
  let grouped = '';
  for (let i = 0; i < intPart.length; i++) {
    const fromEnd = intPart.length - i;
    grouped += intPart[i];
    if (fromEnd > 1 && (fromEnd - 1) % 3 === 0) grouped += '.';
  }
  const body = `${grouped},${frac}`;
  return (neg ? '-' : '') + body + (withSymbol ? ' €' : '');
}

// ---------- dates ----------
// Parse a date string against a token format (DD, MM, YYYY, YY; any separators).
// Returns ISO "YYYY-MM-DD" or null.
export function parseDateWithFormat(raw, format) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const tokens = [];
  const re = /YYYY|YY|DD|MM|D|M/g;
  let m;
  let pattern = '';
  let last = 0;
  while ((m = re.exec(format)) !== null) {
    pattern += escapeRegex(format.slice(last, m.index));
    const tok = m[0];
    tokens.push(tok);
    if (tok === 'YYYY') pattern += '(\\d{4})';
    else if (tok === 'YY') pattern += '(\\d{2})';
    else pattern += '(\\d{1,2})';
    last = m.index + tok.length;
  }
  pattern += escapeRegex(format.slice(last));
  const match = new RegExp('^' + pattern + '$').exec(s);
  if (!match) return null;
  let year = null; let month = null; let day = null;
  tokens.forEach((tok, i) => {
    const v = parseInt(match[i + 1], 10);
    if (tok === 'YYYY') year = v;
    else if (tok === 'YY') year = 2000 + v;
    else if (tok === 'MM' || tok === 'M') month = v;
    else if (tok === 'DD' || tok === 'D') day = v;
  });
  if (year == null || month == null || day == null) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function todayIso(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function isoAddDays(iso, days) {
  const [y, mo, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function isoDayDiff(a, b) {
  const pa = a.split('-').map(Number);
  const pb = b.split('-').map(Number);
  const da = Date.UTC(pa[0], pa[1] - 1, pa[2]);
  const db = Date.UTC(pb[0], pb[1] - 1, pb[2]);
  return Math.round((da - db) / 86400000);
}

// ---------- ids ----------
export function randomDeviceId() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  const rnd = globalThis.crypto?.getRandomValues
    ? Array.from(globalThis.crypto.getRandomValues(new Uint8Array(10)))
    : Array.from({ length: 10 }, () => Math.floor(Math.random() * 256));
  for (const b of rnd) out += alphabet[b % alphabet.length];
  return out;
}

// ---------- base64url (unicode-safe, Node + browser) ----------
export function encodeBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  const b64 = typeof btoa === 'function' ? btoa(bin) : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBase64Url(b64url) {
  let b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  let bytes;
  if (typeof atob === 'function') {
    const bin = atob(b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } else {
    bytes = new Uint8Array(Buffer.from(b64, 'base64'));
  }
  return new TextDecoder().decode(bytes);
}

// ---------- CSV ----------
// Minimal RFC-4180-style parser with configurable delimiter. Handles quoted
// fields, embedded delimiters/newlines, and doubled quotes.
export function parseCsv(text, delimiter = ';') {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const src = text.replace(/^\uFEFF/, '');
  while (i < src.length) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQuotes = true; i++; continue; }
    if (c === delimiter) { row.push(field); field = ''; i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { row.push(field); field = ''; rows.push(row); row = []; i++; continue; }
    field += c; i++;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  // drop fully-empty trailing rows
  return rows.filter((r) => r.some((f) => String(f).trim() !== ''));
}

export function toCsv(rows, delimiter = ';') {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    if (s.includes(delimiter) || s.includes('"') || s.includes('\n') || s.includes('\r')) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  };
  return rows.map((r) => r.map(esc).join(delimiter)).join('\r\n');
}
