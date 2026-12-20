// Photos and videos. Kept on the device in IndexedDB, and uploaded to the
// same private repo (media/ folder) when sync is set up, so other devices
// can download them.

import { api, ready, sync, scheduleSync } from './sync.js';

const PENDING = 'liftlog.pendingMedia';
const MAX_VIDEO_MB = 40;
const urls = new Map();

let dbp;
function db() {
  dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('liftlog-media', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('blobs');
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
    r.onblocked = () => { dbp = null; rej(new Error('Local storage blocked')); };
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}
// If the on-device store is unavailable or stuck (private browsing, a blocked
// upgrade), give up after a few seconds instead of hanging every image.
const timeout = (p, ms = 3000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('Local storage timed out')), ms))]);
async function idb(mode, fn) {
  const d = await timeout(db());
  return new Promise((res, rej) => {
    const tx = d.transaction('blobs', mode);
    const req = fn(tx.objectStore('blobs'));
    tx.oncomplete = () => res(req?.result);
    tx.onerror = () => rej(tx.error);
  });
}
const getLocal = (path) => idb('readonly', (s) => s.get(path));
const putLocal = (path, blob) => idb('readwrite', (s) => s.put(blob, path));

const pending = () => { try { return JSON.parse(localStorage.getItem(PENDING)) || []; } catch { return []; } };
const setPending = (list) => localStorage.setItem(PENDING, JSON.stringify([...new Set(list)]));

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', m4v: 'video/mp4' };
const mimeOf = (path) => MIME[path.split('.').pop().toLowerCase()] || 'application/octet-stream';

function compressImage(file, max = 1400, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const src = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(src);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read image'))), 'image/jpeg', quality);
    };
    img.onerror = () => { URL.revokeObjectURL(src); reject(new Error('Could not read this image format')); };
    img.src = src;
  });
}

// Returns a media item to store on the exercise.
export async function addFile(file) {
  const id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  if (file.type.startsWith('image/')) {
    const blob = await compressImage(file);
    const path = `media/${id}.jpg`;
    await save(path, blob);
    return { id, kind: 'image', path };
  }
  if (file.type.startsWith('video/')) {
    if (file.size > MAX_VIDEO_MB * 1024 * 1024) {
      throw new Error(`Video is ${(file.size / 1048576).toFixed(0)} MB. Keep clips under ${MAX_VIDEO_MB} MB, or add a YouTube link instead.`);
    }
    const ext = (file.name.split('.').pop() || 'mp4').toLowerCase();
    const path = `media/${id}.${MIME[ext] ? ext : 'mp4'}`;
    await save(path, file);
    return { id, kind: 'video', path };
  }
  throw new Error('Pick a photo or a video');
}

async function save(path, blob) {
  await putLocal(path, blob);
  setPending([...pending(), path]);
  if (ready()) scheduleSync(500);
}

export async function mediaURL(path) {
  if (urls.has(path)) return urls.get(path);
  let blob = await getLocal(path).catch(() => null);
  if (!blob && ready()) {
    const r = await api(`/contents/${path}`, { headers: { Accept: 'application/vnd.github.raw+json' } });
    if (r.ok) { blob = new Blob([await r.blob()], { type: mimeOf(path) }); await putLocal(path, blob).catch(() => {}); }
  }
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  urls.set(path, url);
  return url;
}

function toB64(blob) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1]);
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });
}

async function flush() {
  for (const path of pending()) {
    let blob;
    try { blob = await getLocal(path); } catch { return; } // storage busy: keep it queued for next sync
    if (blob) {
      const r = await api(`/contents/${path}`, {
        method: 'PUT',
        body: JSON.stringify({ message: `Add ${path}`, content: await toB64(blob) }),
      });
      if (!r.ok && r.status !== 422) throw new Error(`Media upload failed: ${r.status}`); // 422 = already uploaded
    }
    setPending(pending().filter((p) => p !== path));
  }
}
sync.afterSync.push(flush);

export function pendingCount() { return pending().length; }
