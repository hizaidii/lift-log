// Cloud sync to a PRIVATE GitHub repository you own, using a fine-grained
// access token that can only touch that one repo. The token never leaves
// this device except to talk to api.github.com. If you set a PIN, the token
// is stored encrypted and the PIN is needed once per app session.

import { store, merge, canon } from './store.js';

const CFG = 'liftlog.sync';
const TOK = 'liftlog.tok';
const DATA_FILE = 'data.json';

const listeners = new Set();
export const sync = {
  status: 'off', // off | locked | idle | syncing | ok | error
  error: '',
  last: Number(localStorage.getItem('liftlog.lastSync')) || 0,
  onChange(fn) { listeners.add(fn); },
  afterSync: [],
};
function set(status, error = '') {
  sync.status = status; sync.error = error;
  if (status === 'ok') { sync.last = Date.now(); localStorage.setItem('liftlog.lastSync', String(sync.last)); }
  listeners.forEach((fn) => fn());
}

export function config() { try { return JSON.parse(localStorage.getItem(CFG)); } catch { return null; } }
function token() { const c = config(); return c?.token || sessionStorage.getItem(TOK); }
export function ready() { return !!(config() && token()); }
export function locked() { return !!config() && !token(); }

function refreshStatus() { set(!config() ? 'off' : !token() ? 'locked' : sync.status === 'off' || sync.status === 'locked' ? 'idle' : sync.status, sync.error); }

// ---------- PIN encryption (PBKDF2 + AES-GCM) ----------
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function keyFrom(pin, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encrypt(text, pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(pin, salt), enc.encode(text));
  return { salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}
async function decrypt(box, pin) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) },
    await keyFrom(pin, unb64(box.salt)), unb64(box.ct));
  return dec.decode(pt);
}

// ---------- GitHub API ----------
export async function api(path, opts = {}, tok = token(), cfg = config()) {
  const res = await fetch(`https://api.github.com/repos/${cfg.owner}/${cfg.repo}${path}`, {
    ...opts,
    cache: 'no-store',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${tok}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {}),
    },
  });
  return res;
}
async function fail(res, what) {
  let msg = '';
  try { msg = (await res.json()).message || ''; } catch {}
  const e = new Error(`${what}: ${res.status} ${msg}`.trim());
  e.status = res.status;
  return e;
}
const utf8ToB64 = (s) => { const bytes = enc.encode(s); let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin); };
const b64ToUtf8 = (s) => dec.decode(unb64(s.replace(/\s/g, '')));

async function pull() {
  const r = await api(`/contents/${DATA_FILE}`);
  if (r.status === 404) return { data: null, sha: null };
  if (!r.ok) throw await fail(r, 'Download failed');
  const j = await r.json();
  let text;
  if (j.content && j.encoding === 'base64') text = b64ToUtf8(j.content);
  else { // files over 1 MB come without inline content
    const r2 = await api(`/contents/${DATA_FILE}`, { headers: { Accept: 'application/vnd.github.raw+json' } });
    if (!r2.ok) throw await fail(r2, 'Download failed');
    text = await r2.text();
  }
  return { data: JSON.parse(text), sha: j.sha };
}

async function push(data, sha) {
  const r = await api(`/contents/${DATA_FILE}`, {
    method: 'PUT',
    body: JSON.stringify({ message: `Workout log update ${new Date().toISOString()}`, content: utf8ToB64(JSON.stringify(data)), ...(sha ? { sha } : {}) }),
  });
  if (r.status === 409 || r.status === 422) { const e = await fail(r, 'Conflict'); e.conflict = true; throw e; }
  if (!r.ok) throw await fail(r, 'Upload failed');
}

// ---------- public ----------
export async function connect({ owner, repo, token: tok, pin }) {
  owner = owner.trim(); repo = repo.trim(); tok = tok.trim();
  const cfg = { owner, repo };
  const r = await api('', {}, tok, cfg);
  if (r.status === 401) throw new Error('GitHub rejected the token. Check that you copied it fully and it has not expired.');
  if (r.status === 404) throw new Error(`Can't see ${owner}/${repo}. Check the names, and that the token was given access to this repository.`);
  if (!r.ok) throw await fail(r, 'GitHub error');
  const info = await r.json();
  if (!info.private) throw new Error(`${owner}/${repo} is public. Use a private repository so your data stays private.`);
  if (pin) cfg.tokenEnc = await encrypt(tok, pin); else cfg.token = tok;
  localStorage.setItem(CFG, JSON.stringify(cfg));
  sessionStorage.setItem(TOK, tok);
  set('idle');
  return syncNow();
}

export async function unlock(pin) {
  const c = config();
  if (!c?.tokenEnc) return;
  try { sessionStorage.setItem(TOK, await decrypt(c.tokenEnc, pin)); }
  catch { throw new Error('Wrong PIN'); }
  set('idle');
  return syncNow();
}

export function disconnect() {
  localStorage.removeItem(CFG); sessionStorage.removeItem(TOK);
  set('off');
}

let running = null, again = false, timer = 0;
export function syncNow() {
  if (!ready()) { refreshStatus(); return Promise.resolve(); }
  if (running) { again = true; return running; }
  running = (async () => {
    try { do { again = false; await doSync(); } while (again); }
    finally { running = null; }
  })();
  return running;
}
export function scheduleSync(ms = 1500) { clearTimeout(timer); timer = setTimeout(syncNow, ms); }

async function doSync() {
  set('syncing');
  try {
    for (let attempt = 0; ; attempt++) {
      const { data: remote, sha } = await pull();
      const merged = remote ? merge(store.data, remote) : store.data;
      // Merge again with the live store so edits made while downloading survive.
      const live = merge(store.data, merged);
      if (canon(live) !== canon(store.data)) store.replace(live);
      if (remote && canon(merged) === canon(merge(remote, {}))) break; // cloud already up to date
      try { await push(merged, sha); break; }
      catch (e) { if (e.conflict && attempt < 3) continue; throw e; }
    }
    for (const fn of sync.afterSync) await fn();
    set('ok');
  } catch (e) {
    console.error(e);
    set('error', navigator.onLine ? e.message : 'Offline. Changes are saved on this device and will sync later.');
  }
}

refreshStatus();
