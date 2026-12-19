// Local data store. Everything lives in localStorage and is merged with the
// cloud copy (if sync is set up) record by record, newest edit wins.

const KEY = 'liftlog.data.v1';
const COLLS = ['exercises', 'days', 'logs'];

export const DAYS = [
  ['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'],
  ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday'],
];
const DAY_BY_JS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function empty() {
  return { v: 1, exercises: {}, days: {}, logs: {}, settings: { unit: 'lbs', u: 0 } };
}

function normalize(d) {
  const out = empty();
  if (!d || typeof d !== 'object') return out;
  for (const c of COLLS) if (d[c] && typeof d[c] === 'object') out[c] = d[c];
  if (d.settings) out.settings = { ...out.settings, ...d.settings };
  return out;
}

function load() {
  try { return normalize(JSON.parse(localStorage.getItem(KEY))); } catch { return empty(); }
}

let data = load();
const listeners = new Set();

function persist() { localStorage.setItem(KEY, JSON.stringify(data)); }
function emit(local) { listeners.forEach((fn) => fn(local)); }

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

export const store = {
  get data() { return data; },
  onChange(fn) { listeners.add(fn); },
  put(coll, item) {
    const prev = data[coll][item.id];
    item.u = Math.max(Date.now(), (prev?.u || 0) + 1);
    data[coll][item.id] = item;
    persist(); emit(true);
  },
  remove(coll, id) { store.put(coll, { id, del: true }); },
  setSettings(patch) {
    data.settings = { ...data.settings, ...patch, u: Math.max(Date.now(), data.settings.u + 1) };
    persist(); emit(true);
  },
  // Used by sync and import: swaps in a merged copy without scheduling another sync.
  replace(d) { data = normalize(d); persist(); emit(false); },
};

export function merge(a, b) {
  a = normalize(a); b = normalize(b);
  const out = empty();
  for (const c of COLLS) {
    const ids = new Set([...Object.keys(a[c]), ...Object.keys(b[c])]);
    for (const id of ids) {
      const x = a[c][id], y = b[c][id];
      out[c][id] = !y ? x : !x ? y : (y.u > x.u ? y : x);
    }
  }
  out.settings = b.settings.u > a.settings.u ? b.settings : a.settings;
  return out;
}

// Stable stringify so two copies with the same content compare equal.
export function canon(o) {
  if (Array.isArray(o)) return '[' + o.map(canon).join(',') + ']';
  if (o && typeof o === 'object') {
    return '{' + Object.keys(o).sort().map((k) => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}';
  }
  return JSON.stringify(o);
}

// ---------- queries ----------
const alive = (x) => x && !x.del;

export function exercises() {
  return Object.values(data.exercises).filter(alive).sort((a, b) => a.name.localeCompare(b.name));
}
export function exercise(id) { const e = data.exercises[id]; return alive(e) ? e : null; }

export function day(id) {
  const d = data.days[id];
  return alive(d) ? { exerciseIds: [], label: '', ...d } : { id, label: '', exerciseIds: [] };
}
export function dayExercises(id) { return day(id).exerciseIds.map(exercise).filter(Boolean); }
export function daysFor(exId) { return DAYS.filter(([id]) => day(id).exerciseIds.includes(exId)); }

export function logsFor(exId) {
  return Object.values(data.logs).filter((l) => alive(l) && l.exerciseId === exId)
    .sort((a, b) => b.date.localeCompare(a.date));
}
export function logsOn(date) { return Object.values(data.logs).filter((l) => alive(l) && l.date === date); }
export const logId = (exId, date) => exId + '@' + date;
export function logOn(exId, date) { const l = data.logs[logId(exId, date)]; return alive(l) ? l : null; }
export function lastBefore(exId, date) { return logsFor(exId).find((l) => l.date < date) || null; }

// ---------- dates (local time, YYYY-MM-DD) ----------
export function todayStr() { return toStr(new Date()); }
export function toStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function parse(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(s, n) { const d = parse(s); d.setDate(d.getDate() + n); return toStr(d); }
export function weekdayId(s) { return DAY_BY_JS[parse(s).getDay()]; }
export function daysBetween(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); }
