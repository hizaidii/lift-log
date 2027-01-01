import {
  store, uid, DAYS, exercises, exercise, day, dayExercises, daysFor, logsFor, logsOn, logOn, logId,
  lastBefore, todayStr, parse, addDays, weekdayId, daysBetween, merge,
} from './store.js';
import { sync, config, ready, locked, connect, unlock, disconnect, syncNow, scheduleSync } from './sync.js';
import { addFile, mediaURL, pendingCount } from './media.js';

const $view = document.getElementById('view');
const $scroller = document.getElementById('scroller');
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const unit = () => store.data.settings.unit || 'lbs';
let liveRefresh = false; // whether the current view can safely re-render on remote changes

// ---------- formatting ----------
const fmtLong = (s) => parse(s).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const fmtShort = (s) => parse(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(parse(s).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
function ago(s) {
  const n = daysBetween(s, todayStr());
  if (n === 0) return 'today';
  if (n === 1) return 'yesterday';
  if (n === -1) return 'tomorrow';
  if (n < 0) return `in ${-n} days`;
  if (n < 14) return `${n} days ago`;
  if (n < 60) return `${Math.round(n / 7)} weeks ago`;
  return `${Math.round(n / 30)} months ago`;
}
const num = (v) => (v === '' || v == null ? null : Number(v));
const setText = (s) => `${s.reps ?? '–'} × ${s.weight != null ? s.weight : 'BW'}`;
// Compact form for one-line summaries: "2×12 @ 25, 1×12 @ 30 lbs"
function setsInline(sets) {
  const groups = [];
  for (const s of sets) {
    const g = groups[groups.length - 1];
    if (g && g.reps === s.reps && g.weight === s.weight) g.n++; else groups.push({ ...s, n: 1 });
  }
  const w = sets.some((s) => s.weight != null);
  return groups.map((g) => `${g.n}×${g.reps ?? '–'}${w ? ` @ ${g.weight ?? 'BW'}` : ''}`).join(', ') + (w ? ` ${unit()}` : ' reps');
}
const setChips = (sets) => `<div class="chips">${sets.map((s, i) => `<span class="chip"><b>${i + 1}</b>${h(setText(s))}</span>`).join('')}${sets.some((s) => s.weight != null) ? `<span class="chip-unit">${unit()}</span>` : ''}</div>`;
const topWeight = (l) => Math.max(...l.sets.map((s) => s.weight ?? 0));
const ytId = (url) => (url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/) || [])[1];
const initials = (name) => h(name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase());

// ---------- UI helpers ----------
function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`; t.textContent = msg;
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2400);
}

function sheet(html, mount) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet-backdrop"></div><div class="sheet" role="dialog" aria-modal="true"><div class="sheet-grip"></div>${html}</div>`;
  document.body.append(wrap);
  document.body.classList.add('no-scroll');
  requestAnimationFrame(() => wrap.classList.add('open'));
  const close = () => {
    wrap.classList.remove('open');
    if (!document.querySelector('.sheet-wrap.open')) document.body.classList.remove('no-scroll');
    setTimeout(() => wrap.remove(), 250);
  };
  wrap.querySelector('.sheet-backdrop').onclick = close;
  wrap.querySelectorAll('[data-close]').forEach((b) => (b.onclick = close));
  mount?.(wrap.querySelector('.sheet'), close);
  return close;
}

// What opens when you tap an exercise's thumbnail: its first image (the animated GIF), else a video.
const viewable = (ex) => ex?.media?.find((x) => x.kind === 'image') || ex?.media?.find((x) => x.kind === 'link' && ytId(x.url))
  || ex?.media?.find((x) => x.kind === 'video');

function thumbHTML(ex, cls = 'thumb') {
  const view = viewable(ex) ? ` viewable" data-view="${h(ex.id)}" role="button" aria-label="View ${h(ex.name)}` : '';
  if (ex.thumb) return `<div class="${cls}${view}"><img alt="" data-media="${h(ex.thumb)}"></div>`;
  const m = ex.media?.find((x) => x.kind === 'image') || ex.media?.find((x) => x.kind === 'link' && ytId(x.url));
  if (!m) return `<div class="${cls} initials${view}">${initials(ex.name)}</div>`;
  if (m.kind === 'link') return `<div class="${cls}${view}"><img alt="" loading="lazy" src="https://img.youtube.com/vi/${ytId(m.url)}/mqdefault.jpg"></div>`;
  return `<div class="${cls}${view}"><img alt="" data-media="${h(m.path)}"></div>`;
}
// Tapping a thumbnail anywhere (workout, plan, exercise list, picker) opens it in the viewer
// instead of following the row's link or ticking its checkbox.
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-view]');
  if (!t) return;
  e.preventDefault(); e.stopPropagation();
  const m = viewable(exercise(t.dataset.view));
  if (m) openMedia(m);
}, true);

function mediaTile(m, removable = false) {
  let inner;
  if (m.kind === 'image') inner = `<img alt="" data-media="${h(m.path)}">`;
  else if (m.kind === 'video') inner = `<video muted playsinline preload="metadata" data-media="${h(m.path)}"></video><span class="play">▶</span>`;
  else if (ytId(m.url)) inner = `<img alt="" loading="lazy" src="https://img.youtube.com/vi/${ytId(m.url)}/mqdefault.jpg"><span class="play">▶</span>`;
  else inner = `<span class="link-tile">🔗<small>${h(new URL(m.url).hostname.replace(/^www\./, ''))}</small></span>`;
  return `<div class="media-tile" data-open="${h(m.id)}">${inner}${removable ? `<button class="tile-x" data-remove-media="${h(m.id)}" aria-label="Remove">✕</button>` : ''}</div>`;
}

async function loadMedia(el) {
  const url = await mediaURL(el.dataset.media).catch(() => null);
  if (url) { el.src = url; if (el.tagName === 'VIDEO') el.currentTime = 0.1; }
  else el.closest('.media-tile, .thumb')?.classList.add('missing');
}
// Load images only when they are about to scroll into view. Pages scroll inside $scroller;
// sheets (viewer, picker) live outside it, so they need an observer watching the screen instead.
const observer = (root) => 'IntersectionObserver' in window && new IntersectionObserver((entries, io) => {
  for (const en of entries) if (en.isIntersecting) { io.unobserve(en.target); loadMedia(en.target); }
}, { root, rootMargin: '400px 0px' });
const lazyPage = observer($scroller), lazyScreen = observer(null);
function hydrateMedia(root = document) {
  for (const el of root.querySelectorAll('[data-media]:not([src]):not([data-lazy])')) {
    const io = $scroller.contains(el) ? lazyPage : lazyScreen;
    if (io) { el.dataset.lazy = '1'; io.observe(el); } else loadMedia(el);
  }
}
const creditHTML = (ex) => {
  const c = [...new Set((ex.media || []).map((m) => m.credit).filter(Boolean))];
  return c.length ? `<p class="credit">${c.map(h).join(' · ')}</p>` : '';
};

function openMedia(m) {
  let body;
  if (m.kind === 'image') body = `<img class="viewer-media" alt="" data-media="${h(m.path)}">`;
  else if (m.kind === 'video') body = `<video class="viewer-media" controls playsinline autoplay data-media="${h(m.path)}"></video>`;
  else if (ytId(m.url)) body = `<div class="yt"><iframe src="https://www.youtube-nocookie.com/embed/${ytId(m.url)}?playsinline=1" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>`;
  else { window.open(m.url, '_blank', 'noopener'); return; }
  sheet(`<div class="viewer">${body}${m.credit ? `<p class="credit">${h(m.credit)}</p>` : ''}</div><button class="btn wide" data-close>Close</button>`, (el) => hydrateMedia(el));
}

function bindMediaTiles(root, ex) {
  root.querySelectorAll('[data-open]').forEach((t) => t.addEventListener('click', (e) => {
    if (e.target.closest('[data-remove-media]')) return;
    const m = ex.media.find((x) => x.id === t.dataset.open);
    if (m) openMedia(m);
  }));
}

// Pick exercises in a bottom sheet. multi: returns ids array; single: navigates.
function pickExercises({ title, selected = [], multi, onDone }) {
  let chosen = new Set(selected);
  const listHTML = (q = '') => {
    const all = exercises().filter((e) => !q || (e.name + ' ' + (e.muscle || '')).toLowerCase().includes(q.toLowerCase()));
    if (!all.length) return `<p class="muted center pad">${q ? 'No match.' : 'No exercises yet.'} Type a name above and tap “Create”.</p>`;
    const cap = 120;
    const more = all.length > cap ? `<p class="muted small center pad">Showing ${cap} of ${all.length}. Type to narrow it down.</p>` : '';
    const sel = all.filter((e) => chosen.has(e.id));
    const shown = [...sel, ...all.filter((e) => !chosen.has(e.id))].slice(0, Math.max(cap, sel.length));
    return shown.map((e) => `
      <label class="pick-row">
        ${multi ? `<input type="checkbox" value="${e.id}" aria-label="${h(e.name)}" ${chosen.has(e.id) ? 'checked' : ''}>` : `<input type="radio" name="pick" value="${e.id}" aria-label="${h(e.name)}">`}
        ${thumbHTML(e, 'thumb sm')}
        <span class="grow"><span class="title">${h(e.name)}</span>${e.muscle ? `<span class="meta">${h(e.muscle)}${e.equipment ? ' · ' + h(e.equipment) : ''}</span>` : ''}</span>
      </label>`).join('') + more;
  };
  sheet(`
    <h2 class="sheet-title">${h(title)}</h2>
    <div class="search-row"><input type="search" placeholder="Search or new exercise name" autocomplete="off"><button class="btn small" data-create>Create</button></div>
    <div class="pick-list">${listHTML()}</div>
    ${multi ? `<button class="btn primary wide" data-done>Done</button>` : ''}`, (el, close) => {
    const input = el.querySelector('input[type=search]');
    const list = el.querySelector('.pick-list');
    const bind = () => {
      hydrateMedia(list);
      list.querySelectorAll('input').forEach((i) => i.addEventListener('change', () => {
        if (!multi) { close(); onDone([i.value]); return; }
        i.checked ? chosen.add(i.value) : chosen.delete(i.value);
      }));
    };
    bind();
    input.addEventListener('input', () => { list.innerHTML = listHTML(input.value); bind(); });
    el.querySelector('[data-create]').onclick = () => {
      const name = input.value.trim();
      if (!name) { input.focus(); toast('Type the exercise name first'); return; }
      const ex = { id: uid(), name, muscle: '', notes: '', media: [] };
      store.put('exercises', ex);
      if (!multi) { close(); onDone([ex.id]); return; }
      chosen.add(ex.id); input.value = ''; list.innerHTML = listHTML(); bind();
      toast(`Created ${name}. Add photos later in Exercises.`);
    };
    el.querySelector('[data-done]')?.addEventListener('click', () => { close(); onDone([...chosen]); });
  });
}

// ---------- views ----------
function viewToday(date = todayStr()) {
  liveRefresh = true;
  const wd = weekdayId(date);
  const d = day(wd);
  const planned = dayExercises(wd);
  const extra = logsOn(date).map((l) => exercise(l.exerciseId)).filter((e) => e && !planned.includes(e));
  const isToday = date === todayStr();
  const card = (e) => {
    const done = logOn(e.id, date), last = lastBefore(e.id, date);
    return `<a class="card ex-card ${done ? 'done' : ''}" href="#/log/${e.id}/${date}">
      ${thumbHTML(e)}
      <div class="grow">
        <div class="title">${h(e.name)}</div>
        <div class="meta">${done ? `<span class="ok">✓ Done</span> · ${h(setsInline(done.sets))}`
          : last ? `Last ${h(fmtShort(last.date))}: ${h(setsInline(last.sets))}` : 'First time — no history yet'}</div>
      </div><span class="chev" aria-hidden="true">›</span></a>`;
  };
  const doneCount = planned.filter((e) => logOn(e.id, date)).length;
  $view.innerHTML = `
    <header class="page-head">
      <div class="date-nav">
        <button class="icon-btn" data-go="${addDays(date, -1)}" aria-label="Previous day">‹</button>
        <div class="center grow">
          <div class="eyebrow">${isToday ? 'Today' : h(ago(date))}</div>
          <h1>${h(fmtLong(date))}</h1>
          <label class="date-pick">Change date<input type="date" value="${date}" data-date></label>
        </div>
        <button class="icon-btn" data-go="${addDays(date, 1)}" aria-label="Next day">›</button>
      </div>
      ${!isToday ? `<div class="center"><a class="pill-link" href="#/today">Back to today</a></div>` : ''}
    </header>
    <section class="day-banner">
      <div>
        <div class="eyebrow">${h(DAYS.find(([id]) => id === wd)[1])}'s plan</div>
        <div class="day-name">${h(d.label || (planned.length ? 'Workout' : 'Nothing planned'))}</div>
      </div>
      ${planned.length ? `<div class="progress"><span>${doneCount}/${planned.length}</span><small>done</small></div>` : ''}
    </section>
    <div class="list">
      ${planned.map(card).join('')}
      ${extra.length ? `<div class="list-label">Also logged</div>${extra.map(card).join('')}` : ''}
      ${!planned.length && !extra.length ? `<div class="empty">
        <p>No exercises planned for ${h(DAYS.find(([id]) => id === wd)[1])}.</p>
        <a class="btn" href="#/schedule">Set up your weekly plan</a></div>` : ''}
    </div>
    <button class="btn ghost wide" data-other>+ Log a different exercise</button>`;
  $view.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => go(`#/today/${b.dataset.go}`, true)));
  $view.querySelector('[data-date]').onchange = (e) => e.target.value && go(`#/today/${e.target.value}`, true);
  $view.querySelector('[data-other]').onclick = () =>
    pickExercises({ title: 'Log an exercise', onDone: ([id]) => go(`#/log/${id}/${date}`) });
  hydrateMedia($view);
}

function viewLog(exId, date = todayStr()) {
  liveRefresh = false;
  const ex = exercise(exId);
  if (!ex) return notFound();
  const existing = logOn(exId, date);
  const last = lastBefore(exId, date);
  const history = logsFor(exId).filter((l) => l.date !== date);
  // A new session starts with empty inputs — one per set done last time (or 3 if there's no history) —
  // and last session's numbers show as placeholder hints, so you can type straight over them.
  const hints = last?.sets || [];
  const blank = () => ({ reps: null, weight: null });
  let sets = existing ? existing.sets.map((s) => ({ ...s }))
    : Array.from({ length: hints.length || 3 }, blank);
  const best = history.length ? Math.max(...history.map(topWeight)) : 0;

  $view.innerHTML = `
    <header class="page-head sub">
      <a class="back" href="#/today/${date}">‹ ${date === todayStr() ? 'Today' : h(fmtShort(date))}</a>
      <h1>${h(ex.name)}</h1>
      <div class="sub-row">
        <label class="date-chip"><span>${h(fmtLong(date))}</span><input type="date" value="${date}" data-date></label>
        <a class="pill-link" href="#/exercise/${ex.id}">Details</a>
      </div>
    </header>
    ${ex.media?.length ? `<div class="media-strip">${ex.media.map((m) => mediaTile(m)).join('')}</div>${creditHTML(ex)}` : ''}
    ${ex.notes ? `<details class="panel notes"><summary>How to do it</summary><p>${h(ex.notes).replace(/\n/g, '<br>')}</p></details>` : ''}
    ${last ? `<section class="panel last">
        <div class="panel-head"><span class="eyebrow">Last time</span><span class="muted">${h(fmtShort(last.date))} · ${h(ago(last.date))}</span></div>
        ${setChips(last.sets)}
        ${last.note ? `<p class="muted small">${h(last.note)}</p>` : ''}
        ${best ? `<div class="muted small">Best weight: <b>${best} ${unit()}</b></div>` : ''}
      </section>` : `<section class="panel last"><span class="muted">First time logging this exercise.</span></section>`}
    <section class="panel">
      <div class="panel-head"><span class="eyebrow">${existing ? 'Logged sets' : 'This session'}</span>${!existing && hints.length ? '<span class="muted small">hints from last time</span>' : ''}</div>
      <div class="sets-grid head"><span>Set</span><span>Reps</span><span>Weight (${unit()})</span><span></span></div>
      <div data-rows></div>
      <div class="row-actions">
        <button class="btn small" data-add>+ Add set</button>
        <button class="btn small ghost" data-clear>Clear</button>
      </div>
      <textarea data-note rows="2" placeholder="Notes (optional) — e.g. felt easy, go heavier next time">${h(existing?.note || '')}</textarea>
    </section>
    <div class="actions-bar">
      ${existing ? '<button class="btn danger" data-del>Delete</button>' : ''}
      <button class="btn primary grow" data-save>${existing ? 'Update' : 'Save'} workout</button>
    </div>
    ${history.length ? `<section class="panel">
      <div class="panel-head"><span class="eyebrow">History</span><span class="muted small">${history.length} session${history.length > 1 ? 's' : ''}</span></div>
      ${chart([...history, ...(existing ? [existing] : [])])}
      <div class="history">${history.slice(0, 12).map((l) => `
        <a class="hist-row" href="#/log/${exId}/${l.date}"><span class="hist-date">${h(fmtShort(l.date))}</span>${setChips(l.sets)}</a>`).join('')}</div>
    </section>` : ''}`;

  const rowsEl = $view.querySelector('[data-rows]');
  const defaultWeight = unit() === 'kg' ? '20' : '45';
  const renderRows = () => {
    rowsEl.innerHTML = sets.map((s, i) => {
      const hint = hints[i];
      const repsPh = hint ? hint.reps ?? '–' : '12';
      const weightPh = hint ? hint.weight ?? 'BW' : defaultWeight;
      return `
      <div class="sets-grid">
        <span class="set-no">${i + 1}</span>
        <input type="number" inputmode="numeric" min="0" step="1" placeholder="${h(repsPh)}" value="${s.reps ?? ''}" data-i="${i}" data-k="reps" aria-label="Set ${i + 1} reps">
        <input type="number" inputmode="decimal" min="0" step="any" placeholder="${h(weightPh)}" value="${s.weight ?? ''}" data-i="${i}" data-k="weight" aria-label="Set ${i + 1} weight">
        <button class="icon-btn sm" data-rm="${i}" aria-label="Remove set ${i + 1}">✕</button>
      </div>`;
    }).join('') || '<p class="muted small center">No sets. Tap “Add set”.</p>';
  };
  renderRows();
  rowsEl.addEventListener('input', (e) => { const { i, k } = e.target.dataset; if (i != null) sets[i][k] = num(e.target.value); });
  rowsEl.addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { sets.splice(+b.dataset.rm, 1); renderRows(); } });
  $view.querySelector('[data-add]').onclick = () => {
    sets.push(blank());
    renderRows();
    rowsEl.querySelector(`[data-i="${sets.length - 1}"][data-k="reps"]`)?.focus();
  };
  $view.querySelector('[data-clear]').onclick = () => { sets = sets.map(blank); renderRows(); };
  $view.querySelector('[data-date]').onchange = (e) => e.target.value && go(`#/log/${exId}/${e.target.value}`, true);
  $view.querySelector('[data-save]').onclick = () => {
    const clean = sets.filter((s) => s.reps != null || s.weight != null);
    if (!clean.length) { toast('Enter reps or weight for at least one set', 'warn'); return; }
    store.put('logs', { id: logId(exId, date), exerciseId: exId, date, sets: clean, note: $view.querySelector('[data-note]').value.trim() });
    toast(existing ? 'Updated' : 'Saved 💪');
    go(`#/today/${date}`);
  };
  $view.querySelector('[data-del]')?.addEventListener('click', () => {
    if (!confirm(`Delete the ${fmtShort(date)} log for ${ex.name}?`)) return;
    store.remove('logs', existing.id);
    toast('Deleted');
    go(`#/today/${date}`);
  });
  bindMediaTiles($view, ex);
  hydrateMedia($view);
}

function chart(logs) {
  const pts = logs.map((l) => ({ date: l.date, w: topWeight(l) })).filter((p) => p.w > 0).sort((a, b) => a.date.localeCompare(b.date)).slice(-20);
  if (pts.length < 2) return '';
  const W = 320, H = 110, P = 14;
  const min = Math.min(...pts.map((p) => p.w)), max = Math.max(...pts.map((p) => p.w));
  const x = (i) => P + (i * (W - 2 * P)) / (pts.length - 1);
  const y = (w) => (max === min ? H / 2 : H - P - ((w - min) * (H - 2 * P)) / (max - min));
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.w).toFixed(1)}`).join(' ');
  return `<figure class="chart"><figcaption><span>Heaviest set</span><span>${min}–${max} ${unit()}</span></figcaption>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Heaviest set over time, from ${pts[0].w} to ${pts[pts.length - 1].w} ${unit()}">
      <polyline points="${P},${H - 2} ${line} ${W - P},${H - 2}" class="area"/>
      <polyline points="${line}" class="line"/>
      ${pts.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.w).toFixed(1)}" r="3"><title>${fmtShort(p.date)}: ${p.w} ${unit()}</title></circle>`).join('')}
    </svg>
    <div class="chart-x"><span>${h(fmtShort(pts[0].date))}</span><span>${h(fmtShort(pts[pts.length - 1].date))}</span></div></figure>`;
}

function viewSchedule() {
  liveRefresh = true;
  const today = weekdayId(todayStr());
  $view.innerHTML = `
    <header class="page-head"><h1>Weekly plan</h1><p class="muted">Name each day and pick its exercises. Leave a day empty for rest.</p></header>
    ${DAYS.map(([id, name]) => {
      const d = day(id), exs = dayExercises(id);
      return `<section class="panel day-card ${id === today ? 'is-today' : ''}" data-day="${id}">
        <div class="day-head">
          <h2>${name}${id === today ? ' <span class="tag">Today</span>' : ''}</h2>
          <input class="label-input" placeholder="e.g. Chest & Triceps" value="${h(d.label)}" data-label aria-label="${name} workout name">
        </div>
        ${exs.length ? `<ol class="day-list">${exs.map((e, i) => `
          <li>${thumbHTML(e, 'thumb sm')}<span class="grow">${h(e.name)}</span>
            <button class="icon-btn sm" data-move="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
            <button class="icon-btn sm" data-move="${i}" data-dir="1" ${i === exs.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
            <button class="icon-btn sm" data-drop="${e.id}" aria-label="Remove from ${name}">✕</button></li>`).join('')}</ol>`
          : '<p class="muted small rest">Rest day</p>'}
        <button class="btn small ghost" data-pick>+ Add exercises</button>
      </section>`;
    }).join('')}`;
  $view.querySelectorAll('[data-day]').forEach((sec) => {
    const id = sec.dataset.day;
    const save = (patch) => { const d = day(id); store.put('days', { id, label: d.label, exerciseIds: d.exerciseIds.filter(exercise), ...patch }); };
    sec.querySelector('[data-label]').addEventListener('change', (e) => save({ label: e.target.value.trim() }));
    sec.querySelector('[data-pick]').onclick = () => {
      const cur = day(id).exerciseIds.filter(exercise);
      pickExercises({ title: `${DAYS.find(([x]) => x === id)[1]} exercises`, selected: cur, multi: true,
        onDone: (ids) => { save({ exerciseIds: [...cur.filter((x) => ids.includes(x)), ...ids.filter((x) => !cur.includes(x))] }); viewSchedule(); } });
    };
    sec.querySelectorAll('[data-drop]').forEach((b) => (b.onclick = () => { save({ exerciseIds: day(id).exerciseIds.filter((x) => x !== b.dataset.drop && exercise(x)) }); viewSchedule(); }));
    sec.querySelectorAll('[data-move]').forEach((b) => (b.onclick = () => {
      const ids = day(id).exerciseIds.filter(exercise), i = +b.dataset.move, j = i + +b.dataset.dir;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      save({ exerciseIds: ids }); viewSchedule();
    }));
  });
  hydrateMedia($view);
}

const STARTERS = [
  ['Chest press (machine)', 'Chest'], ['Incline dumbbell press', 'Chest'], ['Cable fly', 'Chest'],
  ['Tricep pushdown', 'Triceps'], ['Overhead tricep extension', 'Triceps'],
  ['Lat pulldown', 'Back'], ['Seated cable row', 'Back'], ['Dumbbell row', 'Back'],
  ['Barbell curl', 'Biceps'], ['Hammer curl', 'Biceps'],
  ['Squat', 'Legs'], ['Leg press', 'Legs'], ['Leg extension', 'Legs'], ['Leg curl', 'Legs'], ['Calf raise', 'Legs'],
  ['Shoulder press', 'Shoulders'], ['Lateral raise', 'Shoulders'],
];

function viewExercises() {
  liveRefresh = true;
  const all = exercises();
  const groups = {};
  for (const e of all) (groups[e.muscle?.trim() || 'Other'] ||= []).push(e);
  const names = Object.keys(groups).sort((a, b) => (a === 'Other') - (b === 'Other') || a.localeCompare(b));
  const planned = new Set(DAYS.flatMap(([d]) => day(d).exerciseIds));
  const mine = all.filter((e) => planned.has(e.id) || logsFor(e.id).length);
  const big = all.length > 40; // collapse groups once the library is large
  const card = (e, g) => {
    const last = logsFor(e.id)[0];
    return `<a class="card ex-card" href="#/exercise/${e.id}" data-name="${h((e.name + ' ' + g).toLowerCase())}">${thumbHTML(e)}
      <div class="grow"><div class="title">${h(e.name)}</div><div class="meta">${last ? `Last ${h(fmtShort(last.date))}: ${h(setsInline(last.sets))}` : h(e.equipment || 'Not logged yet')}</div></div><span class="chev">›</span></a>`;
  };
  const group = (label, list, open) => big
    ? `<details class="group" ${open ? 'open' : ''}><summary>${h(label)}<span>${list.length}</span></summary><div class="list">${list.map((e) => card(e, label)).join('')}</div></details>`
    : `<div class="list-label">${h(label)}</div><div class="list">${list.map((e) => card(e, label)).join('')}</div>`;
  $view.innerHTML = `
    <header class="page-head row"><h1>Exercises</h1><a class="btn primary small" href="#/exercise/new/edit">+ New</a></header>
    ${all.length > 6 ? '<input type="search" class="search" placeholder="Search exercises" data-q>' : ''}
    <div data-list>
    ${all.length ? (big && mine.length ? group('In your plan', mine, true) : '') + names.map((g) => group(g, groups[g], !big)).join('')
    : `<div class="empty"><p>Your exercise library is empty.</p>
        <a class="btn primary" href="#/exercise/new/edit">Add an exercise</a>
        <button class="btn ghost" data-starters>Add ${STARTERS.length} common exercises</button></div>`}
    </div>`;
  $view.querySelector('[data-starters]')?.addEventListener('click', () => {
    for (const [name, muscle] of STARTERS) store.put('exercises', { id: uid(), name, muscle, notes: '', media: [] });
    toast('Added starter exercises'); viewExercises();
  });
  $view.querySelectorAll('details.group').forEach((d) => (d.dataset.wasOpen = d.open ? '1' : ''));
  $view.querySelector('[data-q]')?.addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase();
    $view.querySelectorAll('[data-name]').forEach((c) => (c.hidden = !c.dataset.name.includes(q)));
    $view.querySelectorAll('.list').forEach((l) => {
      const hide = ![...l.children].some((c) => !c.hidden);
      const wrap = l.closest('details');
      if (wrap) { wrap.hidden = hide; if (q) wrap.open = true; else wrap.open = wrap.dataset.wasOpen === '1'; }
      else { l.hidden = hide; l.previousElementSibling.hidden = hide; }
    });
  });
  hydrateMedia($view);
}

function viewExercise(id) {
  liveRefresh = true;
  const ex = exercise(id);
  if (!ex) return notFound();
  const logs = logsFor(id);
  const on = daysFor(id);
  const best = logs.length ? Math.max(...logs.map(topWeight)) : 0;
  $view.innerHTML = `
    <header class="page-head sub">
      <a class="back" href="#/exercises">‹ Exercises</a>
      <div class="row"><h1>${h(ex.name)}</h1><a class="btn small" href="#/exercise/${id}/edit">Edit</a></div>
      <div class="muted">${h(ex.muscle || '')}${ex.muscle && on.length ? ' · ' : ''}${on.length ? 'On ' + on.map(([, n]) => n.slice(0, 3)).join(', ') : ''}</div>
    </header>
    ${ex.media?.length ? `<div class="media-grid">${ex.media.map((m) => mediaTile(m)).join('')}</div>${creditHTML(ex)}` : ''}
    ${ex.notes ? `<section class="panel"><div class="eyebrow">How to do it</div><p>${h(ex.notes).replace(/\n/g, '<br>')}</p></section>` : ''}
    <a class="btn primary wide" href="#/log/${id}/${todayStr()}">${logOn(id, todayStr()) ? 'View today’s log' : 'Log it today'}</a>
    ${logs.length ? `<section class="panel">
      <div class="stats"><div><b>${logs.length}</b><small>sessions</small></div><div><b>${best || '–'}</b><small>best ${unit()}</small></div><div><b>${h(fmtShort(logs[0].date))}</b><small>last done</small></div></div>
      ${chart(logs)}
      <div class="history">${logs.map((l) => `<a class="hist-row" href="#/log/${id}/${l.date}"><span class="hist-date">${h(fmtShort(l.date))}</span>${setChips(l.sets)}</a>`).join('')}</div>
    </section>` : '<p class="muted center pad">No sessions logged yet.</p>'}`;
  bindMediaTiles($view, ex);
  hydrateMedia($view);
}

function viewExerciseEdit(id) {
  liveRefresh = false;
  const isNew = id === 'new';
  const orig = isNew ? null : exercise(id);
  if (!isNew && !orig) return notFound();
  const ex = orig ? structuredClone(orig) : { id: uid(), name: '', muscle: '', notes: '', media: [] };
  ex.media ||= [];
  const muscles = [...new Set([...exercises().map((e) => e.muscle).filter(Boolean), 'Chest', 'Back', 'Legs', 'Shoulders', 'Biceps', 'Triceps', 'Core'])];
  const back = isNew ? '#/exercises' : `#/exercise/${id}`;
  $view.innerHTML = `
    <header class="page-head sub"><a class="back" href="${back}">‹ Cancel</a><h1>${isNew ? 'New exercise' : 'Edit exercise'}</h1></header>
    <form class="panel form" data-form>
      <label>Name<input name="name" required placeholder="e.g. Chest press" value="${h(ex.name)}" autocomplete="off"></label>
      <label>Muscle group<input name="muscle" list="muscles" placeholder="e.g. Chest" value="${h(ex.muscle)}" autocomplete="off"></label>
      <datalist id="muscles">${muscles.map((m) => `<option value="${h(m)}">`).join('')}</datalist>
      <label>How to do it <span class="muted">(optional)</span><textarea name="notes" rows="4" placeholder="Seat height 4, keep elbows at 45°, slow on the way down…">${h(ex.notes)}</textarea></label>
      <div class="field-label">Reference photos & videos</div>
      <div class="media-grid" data-media-list></div>
      <div class="media-add">
        <label class="btn small">📷 Photo<input type="file" accept="image/*" multiple hidden data-file></label>
        <label class="btn small">🎬 Video<input type="file" accept="video/*" hidden data-file></label>
        <button type="button" class="btn small" data-link>🔗 Link</button>
      </div>
      <p class="muted small">Photos are resized to save space. For long videos, a YouTube or Instagram link works best.</p>
    </form>
    <div class="actions-bar">
      ${isNew ? '' : '<button class="btn danger" data-del>Delete</button>'}
      <button class="btn primary grow" data-save>Save</button>
    </div>`;
  const form = $view.querySelector('[data-form]');
  const list = $view.querySelector('[data-media-list]');
  const renderMedia = () => {
    list.innerHTML = ex.media.map((m) => mediaTile(m, true)).join('') || '<p class="muted small">None yet.</p>';
    list.querySelectorAll('[data-remove-media]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); ex.media = ex.media.filter((m) => m.id !== b.dataset.removeMedia); renderMedia(); }));
    bindMediaTiles(list, ex);
    hydrateMedia(list);
  };
  renderMedia();
  $view.querySelectorAll('[data-file]').forEach((inp) => inp.addEventListener('change', async () => {
    for (const f of inp.files) {
      try { toast(`Adding ${f.type.startsWith('video') ? 'video' : 'photo'}…`); ex.media.push(await addFile(f)); renderMedia(); }
      catch (err) { toast(err.message, 'warn'); }
    }
    inp.value = '';
  }));
  $view.querySelector('[data-link]').onclick = () => {
    const url = prompt('Paste a link (YouTube, Instagram, any page):');
    if (!url) return;
    try { const u = new URL(url.trim()); if (!/^https?:$/.test(u.protocol)) throw 0; ex.media.push({ id: uid().slice(0, 8), kind: 'link', url: u.href }); renderMedia(); }
    catch { toast('That doesn’t look like a web link', 'warn'); }
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); $view.querySelector('[data-save]').click(); });
  $view.querySelector('[data-save]').onclick = () => {
    const fd = new FormData(form);
    const name = String(fd.get('name')).trim();
    if (!name) { toast('Give the exercise a name', 'warn'); form.name.focus(); return; }
    store.put('exercises', { ...ex, name, muscle: String(fd.get('muscle')).trim(), notes: String(fd.get('notes')).trim() });
    toast('Saved');
    go(`#/exercise/${ex.id}`, true);
  };
  $view.querySelector('[data-del]')?.addEventListener('click', () => {
    if (!confirm(`Delete “${orig.name}”? It will be removed from your weekly plan. Its logged history is kept but hidden.`)) return;
    store.remove('exercises', id);
    for (const [d] of DAYS) { const dd = day(d); if (dd.exerciseIds.includes(id)) store.put('days', { ...dd, exerciseIds: dd.exerciseIds.filter((x) => x !== id) }); }
    toast('Deleted'); go('#/exercises', true);
  });
}

function syncLine() {
  const s = sync.status;
  if (s === 'off') return 'Not connected — data is saved on this device only.';
  if (s === 'locked') return 'Locked — enter your PIN to sync.';
  if (s === 'syncing') return 'Syncing…';
  if (s === 'error') return `Problem: ${sync.error}`;
  return sync.last ? `Synced ${new Date(sync.last).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : 'Connected';
}

function viewSettings() {
  liveRefresh = false;
  const cfg = config();
  $view.innerHTML = `
    <header class="page-head"><h1>Settings</h1></header>
    <section class="panel">
      <div class="eyebrow">Weight unit</div>
      <div class="segmented" data-unit>${['lbs', 'kg'].map((u) => `<button class="${unit() === u ? 'on' : ''}" data-u="${u}">${u}</button>`).join('')}</div>
      <p class="muted small">Changes the label only; numbers you already logged stay as they are.</p>
    </section>
    <section class="panel">
      <div class="eyebrow">Cloud sync &amp; backup</div>
      <p class="sync-line ${sync.status}">${h(syncLine())}${pendingCount() ? ` · ${pendingCount()} media waiting to upload` : ''}</p>
      ${!cfg ? `
        <p class="muted small">Sync saves your data to a <b>private</b> GitHub repository you own, so it's backed up and shared between your phone and computer. See the README for the 2-minute setup.</p>
        <form class="form" data-connect>
          <label>GitHub username<input name="owner" required autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="your-username"></label>
          <label>Private data repository<input name="repo" required autocapitalize="off" spellcheck="false" value="lift-log-data"></label>
          <label>Access token<input name="token" type="password" required autocomplete="off" placeholder="github_pat_…"></label>
          <label>PIN for this device <span class="muted">(optional)</span><input name="pin" type="password" inputmode="numeric" autocomplete="off" placeholder="4–8 digits"></label>
          <p class="muted small">With a PIN, the token is stored encrypted and you enter the PIN when you open the app. Without one, the token is stored as-is on this device.</p>
          <button class="btn primary wide">Connect</button>
        </form>`
      : sync.status === 'locked' ? `
        <form class="form" data-unlock><label>PIN<input name="pin" type="password" inputmode="numeric" required autocomplete="off"></label><button class="btn primary wide">Unlock</button></form>
        <button class="btn ghost wide" data-disconnect>Disconnect this device</button>`
      : `<p class="muted small">Repository: <b>${h(cfg.owner)}/${h(cfg.repo)}</b>${cfg.tokenEnc ? ' · PIN protected' : ''}</p>
        <div class="row-actions"><button class="btn small" data-sync>Sync now</button><button class="btn small ghost" data-disconnect>Disconnect this device</button></div>`}
    </section>
    <section class="panel">
      <div class="eyebrow">Manual backup</div>
      <p class="muted small">Download all exercises, plans and logs as a file, or restore from one. (Photos and videos aren't included.)</p>
      <div class="row-actions"><button class="btn small" data-export>Export backup</button><label class="btn small ghost">Import backup<input type="file" accept="application/json,.json" hidden data-import></label></div>
    </section>
    <p class="muted small center pad">Lift Log · ${exercises().length} exercises · ${Object.values(store.data.logs).filter((l) => !l.del).length} sessions logged</p>`;
  $view.querySelectorAll('[data-u]').forEach((b) => (b.onclick = () => { store.setSettings({ unit: b.dataset.u }); viewSettings(); }));
  $view.querySelector('[data-connect]')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    if (f.pin && !/^\d{4,8}$/.test(f.pin)) { toast('PIN must be 4–8 digits', 'warn'); return; }
    const btn = e.target.querySelector('button'); btn.disabled = true; btn.textContent = 'Connecting…';
    try { await connect(f); toast(sync.status === 'error' ? sync.error : 'Connected and synced', sync.status === 'error' ? 'warn' : ''); viewSettings(); }
    catch (err) { toast(err.message, 'warn'); btn.disabled = false; btn.textContent = 'Connect'; }
  });
  $view.querySelector('[data-unlock]')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await unlock(new FormData(e.target).get('pin')); viewSettings(); } catch (err) { toast(err.message, 'warn'); }
  });
  $view.querySelector('[data-sync]')?.addEventListener('click', async () => { await syncNow(); viewSettings(); });
  $view.querySelector('[data-disconnect]')?.addEventListener('click', () => {
    if (!confirm('Disconnect sync on this device? Your data stays on this device and in your GitHub repo.')) return;
    disconnect(); viewSettings();
  });
  $view.querySelector('[data-export]').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(store.data, null, 2)], { type: 'application/json' }));
    a.download = `lift-log-backup-${todayStr()}.json`;
    a.click();
  };
  $view.querySelector('[data-import]').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (!d || d.v !== 1) throw new Error();
      store.replace(merge(store.data, d)); scheduleSync(200);
      toast('Backup imported'); viewSettings();
    } catch { toast('That file is not a Lift Log backup', 'warn'); }
  };
}

function notFound() {
  liveRefresh = false;
  $view.innerHTML = `<div class="empty"><p>That page doesn't exist (maybe it was deleted).</p><a class="btn" href="#/today">Go to today</a></div>`;
}

// ---------- router & shell ----------
function go(hash, replace = false) {
  if (replace) { history.replaceState(null, '', hash); route(); }
  else location.hash = hash;
}

function route() {
  const [r = 'today', a, b] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const tab = { log: 'today', exercise: 'exercises' }[r] || r;
  document.querySelectorAll('.tabbar a').forEach((t) => t.classList.toggle('on', t.dataset.tab === tab));
  const valid = (d) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined);
  if (r === 'today' || r === '') viewToday(valid(a));
  else if (r === 'log') viewLog(a, valid(b));
  else if (r === 'schedule') viewSchedule();
  else if (r === 'exercises') viewExercises();
  else if (r === 'exercise' && b === 'edit') viewExerciseEdit(a);
  else if (r === 'exercise') viewExercise(a);
  else if (r === 'settings') viewSettings();
  else notFound();
}

let lastHash = location.hash;
window.addEventListener('hashchange', () => {
  const sameView = lastHash.split('/')[1] === location.hash.split('/')[1];
  lastHash = location.hash;
  route();
  if (!sameView) $scroller.scrollTop = 0;
});

// iPhone home-screen app: iOS reports the screen short by the status bar's height, which
// left a gap under the tab bar. When the app fills the screen, size it to the real screen.
function fitScreen() {
  const portrait = matchMedia('(orientation: portrait)').matches;
  const a = Math.min(screen.width, screen.height), b = Math.max(screen.width, screen.height);
  const [w, hgt] = portrait ? [a, b] : [b, a];
  const full = navigator.standalone === true && Math.abs(innerWidth - w) <= 1 && innerHeight < hgt;
  document.documentElement.style.setProperty('--app-h', full ? hgt + 'px' : '');
}
fitScreen();
addEventListener('resize', fitScreen);
addEventListener('orientationchange', () => setTimeout(fitScreen, 300));

// iOS sometimes leaves the whole page shifted after the keyboard closes; snap it back.
document.addEventListener('focusout', () => setTimeout(() => {
  if (!typing() && (window.scrollY || document.documentElement.scrollTop)) window.scrollTo(0, 0);
}, 100));

// Don't re-render under someone who is typing.
const typing = () => document.activeElement?.matches?.('input, textarea, select');
store.onChange((local) => {
  if (local) scheduleSync();
  else if (liveRefresh && !typing() && !document.querySelector('.sheet-wrap')) route();
});

const dot = document.querySelector('[data-sync-dot]');
function paintDot() {
  dot.className = `sync-dot ${sync.status}`;
  dot.title = syncLine();
  dot.setAttribute('aria-label', syncLine());
}
sync.onChange(paintDot);
dot.onclick = () => (locked() ? askPin() : ready() ? syncNow() : go('#/settings'));

function askPin() {
  sheet(`<h2 class="sheet-title">Unlock sync</h2>
    <p class="muted small">Enter your PIN to sync with ${h(config().owner)}/${h(config().repo)}. You can keep logging without it — changes sync once you unlock.</p>
    <form class="form" data-pin><input name="pin" type="password" inputmode="numeric" autocomplete="off" required placeholder="PIN" aria-label="PIN">
    <button class="btn primary wide">Unlock</button></form>
    <button class="btn ghost wide" data-close>Not now</button>`, (el, close) => {
    const inp = el.querySelector('input'); setTimeout(() => inp.focus(), 250);
    el.querySelector('[data-pin]').onsubmit = async (e) => {
      e.preventDefault();
      try { await unlock(inp.value); close(); toast('Unlocked'); if (liveRefresh || location.hash.startsWith('#/settings')) route(); }
      catch (err) { inp.value = ''; toast(err.message, 'warn'); }
    };
  });
}

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ready()) syncNow(); });
window.addEventListener('online', () => ready() && syncNow());

paintDot();
route();
if (locked()) askPin(); else syncNow();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
