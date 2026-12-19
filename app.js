// Simba: Augentropfen-Plan und Oma-Kalender.
// Daten liegen in Supabase und werden nur über die Funktionen simba_* gelesen und geschrieben
// (siehe supabase/setup.sql). Jede Person meldet sich mit ihrem Login-Code an.
'use strict';
{
const CONFIG = window.SIMBA_CONFIG || {};
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const DEF = {
  drops: [
    { id: 'a', name: 'Sorte 1', times: ['08:00', '14:00', '20:00'] },
    { id: 'b', name: 'Sorte 2', times: ['08:00', '20:00'] },
  ],
  grace: 60,
};
const CODE_KEY = 'simba-code';
const POLL_MS = 30000;

let code = null, me = null, plan = DEF, people = [], gaben = {}, trips = {}, loaded = false, busy = false;
let month = new Date(); month.setDate(1); month.setHours(12, 0, 0, 0);

const pad = (n) => String(n).padStart(2, '0');
const dstr = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const hm = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
const daysAgo = (k) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - k); return d; };
const at = (day, time) => { const [H, M] = time.split(':').map(Number); const d = new Date(day); d.setHours(H, M, 0, 0); return d; };
const key = (date, drop, i) => date + '_' + drop + '_' + i;
const okTime = (s) => /^\d{1,2}:\d{2}$/.test(s) && +s.split(':')[0] < 24 && +s.split(':')[1] < 60;
const normT = (s) => { const [H, M] = s.split(':'); return pad(+H) + ':' + M; };
const okD = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const parseD = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const fmt = (s) => parseD(s).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'long' });
const span = (x) => (x.von === x.bis ? fmt(x.von) : fmt(x.von) + ' bis ' + fmt(x.bis));

try { code = localStorage.getItem(CODE_KEY); } catch (e) { /* privater Modus */ }

// ---------- Supabase ----------
async function rpc(fn, args) {
  const headers = { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey };
  // Ältere "anon"-Schlüssel sind JWTs und gehören zusätzlich in den Authorization-Header
  if (!String(CONFIG.supabaseKey).startsWith('sb_')) headers.Authorization = `Bearer ${CONFIG.supabaseKey}`;
  const res = await fetch(`${String(CONFIG.supabaseUrl).replace(/\/+$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers, body: JSON.stringify(args),
  });
  if (!res.ok) {
    const err = new Error(`Supabase ${fn}: ${res.status}`);
    err.status = res.status;
    try { err.detail = await res.json(); } catch (x) { /* ignore */ }
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

function cleanPlan(p) {
  if (!p || !Array.isArray(p.drops) || p.drops.length !== 2) return DEF;
  return {
    drops: p.drops.map((x, j) => ({
      id: j ? 'b' : 'a',
      name: String(x?.name || DEF.drops[j].name),
      times: (Array.isArray(x?.times) ? x.times : []).map(String).filter(okTime).map(normT),
    })),
    grace: Number(p.grace) || 60,
  };
}

async function refresh() {
  if (!code || busy) return;
  try {
    const st = await rpc('simba_state', { p_code: code, p_since: dstr(daysAgo(7)), p_oma_since: dstr(daysAgo(120)) });
    if (!st) { logout('Dein Login-Code gilt nicht mehr. Bitte neu anmelden.'); return; }
    me = String(st.name);
    plan = cleanPlan(st.plan);
    people = (st.people || []).map(String);
    const g = {};
    (st.gaben || []).forEach((x) => {
      if (x && typeof x.key === 'string') g[x.key] = { date: String(x.day), by: String(x.by), time: hm(new Date(x.at)) };
    });
    gaben = g;
    const t = {};
    (st.oma || []).forEach((x) => {
      if (x && okD(String(x.von)) && okD(String(x.bis))) t[x.id] = { von: String(x.von), bis: String(x.bis), notiz: String(x.notiz || ''), by: String(x.by || '') };
    });
    trips = t;
    loaded = true;
    if (!$('setup').open) fillSetup();
    $('status').textContent = '';
    renderAll();
  } catch (e) {
    $('banner').className = '';
    $('banner').textContent = loaded ? 'Keine Verbindung. Die Anzeige ist vielleicht nicht aktuell.' : 'Keine Verbindung zur Datenbank. Bist du online?';
  }
}

// ---------- Augentropfen ----------
function slotsFor(day) {
  const date = dstr(day), out = [];
  plan.drops.forEach((dr) => dr.times.forEach((tm, i) => out.push({ date, drop: dr.id, name: dr.name, i, tm, when: at(day, tm), g: gaben[key(date, dr.id, i)] })));
  return out.sort((x, y) => x.when - y.when || x.drop.localeCompare(y.drop));
}
function state(s, now) {
  if (s.g) return 'done';
  const diff = (now - s.when) / 60000;
  if (diff > plan.grace) return 'late';
  if (diff >= -60) return 'due';
  return 'later';
}
function render() {
  const now = new Date(), today = daysAgo(0);
  $('today').textContent = now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  $('meBtn').textContent = me ? me + ' · Abmelden' : 'Abmelden';
  const list = slotsFor(today);
  $('slots').innerHTML = list.map((s) => {
    const st = state(s, now);
    const label = st === 'done' ? '✓ ' + esc(s.g.by) + ' ' + esc(s.g.time) : { late: 'Vergessen?', due: 'Jetzt geben', later: 'Später' }[st];
    const sub = st === 'done' ? 'Eingetragen' : st === 'late' ? 'Seit ' + Math.round((now - s.when) / 60000) + ' Min. offen' : st === 'due' ? 'Fällig' : 'Noch nicht fällig';
    return `<button type="button" class="slot ${st}" data-k="${esc(key(s.date, s.drop, s.i))}"><span class="t">${esc(s.tm)}</span><span><span class="n">${esc(s.name)}</span><br><span class="s">${sub}</span></span><span class="b">${label}</span></button>`;
  }).join('');

  const late = list.filter((s) => state(s, now) === 'late'), due = list.filter((s) => state(s, now) === 'due');
  const b = $('banner');
  if (!code) { b.className = ''; b.textContent = 'Bitte anmelden.'; }
  else if (!loaded) { b.className = ''; b.textContent = 'Wird geladen …'; }
  else if (late.length) { b.className = 'bad'; b.textContent = 'Noch offen: ' + late.map((s) => s.name + ' (' + s.tm + ')').join(', ') + '. Wer kann gerade?'; }
  else if (due.length) { b.className = ''; b.textContent = 'Jetzt dran: ' + due.map((s) => s.name + ' (' + s.tm + ')').join(', '); }
  else if (list.every((s) => s.g)) { b.className = 'ok'; b.textContent = 'Alles erledigt für heute. Danke!'; }
  else { const nx = list.find((s) => !s.g); b.className = 'ok'; b.textContent = 'Alles im Plan. Nächste Gabe: ' + nx.name + ' um ' + nx.tm; }
  document.title = (loaded && late.length ? '(' + late.length + ') ' : '') + 'Simba';

  const cols = [];
  plan.drops.forEach((dr) => dr.times.forEach((tm, i) => cols.push({ drop: dr.id, name: dr.name, i, tm })));
  let html = '<thead><tr><th>Tag</th>' + cols.map((c) => `<th>${esc(c.name)}<br>${esc(c.tm)}</th>`).join('') + '</tr></thead><tbody>';
  for (let k = 0; k < 7; k++) {
    const day = daysAgo(k), date = dstr(day);
    html += '<tr><td>' + (k === 0 ? 'Heute' : k === 1 ? 'Gestern' : esc(day.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' }))) + '</td>';
    cols.forEach((c) => {
      const g = gaben[key(date, c.drop, c.i)];
      if (g) html += `<td>${esc(g.by)}<br>${esc(g.time)}</td>`;
      else if (loaded && (now - at(day, c.tm)) / 60000 > plan.grace) html += '<td class="miss">fehlt</td>';
      else html += '<td class="open">–</td>';
    });
    html += '</tr>';
  }
  $('hist').innerHTML = html + '</tbody>';

  const week = dstr(daysAgo(6)), cnt = {};
  Object.values(gaben).forEach((g) => { if (g.date >= week) cnt[g.by] = (cnt[g.by] || 0) + 1; });
  const names = [...new Set([...people, ...Object.keys(cnt)])], max = Math.max(1, ...Object.values(cnt));
  $('bars').innerHTML = names.map((p) => `<div class="bar"><span>${esc(p)}</span><span><i style="width:${((cnt[p] || 0) / max * 100).toFixed(0)}%"></i></span><span>${cnt[p] || 0}</span></div>`).join('');
}

function sheet(title, text, body) {
  $('shTitle').textContent = title; $('shText').textContent = text; $('shBody').innerHTML = body;
  $('sheet').classList.add('on');
}
function close() { $('sheet').classList.remove('on'); }
$('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') close(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

function findSlot(k) {
  const [date, drop, i] = k.split('_');
  const dr = plan.drops.find((d) => d.id === drop);
  return dr && { date, drop, i: +i, name: dr.name, tm: dr.times[+i] };
}
function fail(el, e) {
  el.className = 'note err';
  el.textContent = e && e.status === 401 ? 'Zugang zur Datenbank fehlt. Bitte Silas Bescheid sagen.' : 'Speichern hat nicht geklappt. Bist du online? Bitte nochmal versuchen.';
}
async function give(k) {
  const s = findSlot(k); if (!s) return;
  gaben[k] = { date: s.date, by: me, time: hm(new Date()) }; render();
  busy = true;
  try {
    const r = await rpc('simba_give', { p_code: code, p_day: s.date, p_drop: s.drop, p_slot: s.i, p_soll: s.tm });
    if (!r) { logout('Dein Login-Code gilt nicht mehr. Bitte neu anmelden.'); return; }
    gaben[k] = { date: s.date, by: String(r.by), time: hm(new Date(r.at)) };
    if (r.by !== me) $('status').textContent = r.by + ' hat diese Gabe schon eingetragen.';
  } catch (e) { delete gaben[k]; fail($('status'), e); }
  busy = false; render();
}
async function undo(k) {
  const old = gaben[k]; delete gaben[k]; render();
  busy = true;
  try { await rpc('simba_undo', { p_code: code, p_key: k }); }
  catch (e) { gaben[k] = old; fail($('status'), e); }
  busy = false; render();
}

$('slots').addEventListener('click', (e) => {
  const b = e.target.closest('[data-k]'); if (!b) return;
  const k = b.dataset.k, s = findSlot(k); if (!s) return;
  const g = gaben[k];
  if (g) {
    sheet(s.name + ' um ' + s.tm, g.by + ' hat um ' + g.time + ' eingetragen.',
      '<div class="row"><button type="button" class="btn red" id="shUndo">Eintrag löschen</button><button type="button" class="btn ghost" id="shNo">Passt so</button></div>');
    $('shUndo').onclick = () => { close(); undo(k); };
    $('shNo').onclick = close;
    return;
  }
  sheet(s.name + ' gegeben?', 'Wird eingetragen als ' + me + ', jetzt um ' + hm(new Date()) + '.',
    '<div class="row"><button type="button" class="btn" id="shYes">Ja, gegeben</button><button type="button" class="btn ghost" id="shNo">Abbrechen</button></div>');
  $('shYes').onclick = () => { close(); give(k); };
  $('shNo').onclick = close;
});

function fillSetup() {
  const [a, b] = plan.drops;
  $('nA').value = a.name; $('tA').value = a.times.join(', ');
  $('nB').value = b.name; $('tB').value = b.times.join(', ');
  $('grace').value = plan.grace;
}
$('save').addEventListener('click', async () => {
  const msg = $('saveMsg'); msg.className = 'note';
  const tl = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const tA = tl($('tA').value), tB = tl($('tB').value);
  if (![...tA, ...tB].every(okTime)) { msg.textContent = 'Bitte Uhrzeiten so schreiben: 08:00, 14:00, 20:00'; return; }
  if (tA.length > 12 || tB.length > 12) { msg.textContent = 'Höchstens 12 Uhrzeiten pro Sorte.'; return; }
  const grace = Math.max(10, Math.min(240, parseInt($('grace').value, 10) || 60));
  const next = {
    drops: [
      { id: 'a', name: $('nA').value.trim() || 'Sorte 1', times: tA.map(normT) },
      { id: 'b', name: $('nB').value.trim() || 'Sorte 2', times: tB.map(normT) },
    ],
    grace,
  };
  try {
    const ok = await rpc('simba_plan_save', { p_code: code, p_plan: next });
    if (!ok) { msg.textContent = 'Speichern hat nicht geklappt.'; return; }
    plan = next; renderAll(); msg.textContent = 'Gespeichert. Gilt jetzt für alle.';
  } catch (e) { fail(msg, e); }
});

// ---------- Oma-Kalender ----------
const tripsOn = (ds) => Object.entries(trips).filter(([, x]) => x.von <= ds && x.bis >= ds);
function renderOma() {
  $('mTitle').textContent = month.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  const start = new Date(month); start.setDate(1 - ((month.getDay() + 6) % 7));
  const tdy = dstr(new Date());
  let html = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((w) => `<span class="wd">${w}</span>`).join('');
  for (let k = 0; k < 42; k++) {
    const d = new Date(start); d.setDate(start.getDate() + k);
    if (k >= 35 && d.getMonth() !== month.getMonth()) break;
    const ds = dstr(d), on = tripsOn(ds);
    const cls = [d.getMonth() !== month.getMonth() ? 'x' : '', on.length ? 'oma' : '', ds === tdy ? 'now' : ''].join(' ');
    html += `<button type="button" class="${cls}" data-d="${ds}" aria-label="${esc(fmt(ds))}${on.length ? ', bei Oma' : ''}">${d.getDate()}${on.length ? '<small>Oma</small>' : ''}</button>`;
  }
  $('cal').innerHTML = html;
  const list = Object.entries(trips).filter(([, x]) => x.bis >= tdy).sort((a, b) => a[1].von.localeCompare(b[1].von));
  $('trips').innerHTML = !loaded ? '<p class="note">Wird geladen …</p>' : list.length ? list.map(([id, x]) => {
    const nowIn = x.von <= tdy;
    return `<div class="trip"><span><b>${esc(span(x))}</b>${nowIn ? '<span class="note">Gerade bei Oma. </span>' : ''}${x.notiz ? '<span>' + esc(x.notiz) + '</span><br>' : ''}<span class="note">Eingetragen von ${esc(x.by || 'jemandem')}</span></span><button type="button" data-del="${esc(id)}">Löschen</button></div>`;
  }).join('') : '<p class="note">Gerade ist kein Oma-Besuch eingetragen.</p>';
}
$('mPrev').addEventListener('click', () => { month.setMonth(month.getMonth() - 1); renderOma(); });
$('mNext').addEventListener('click', () => { month.setMonth(month.getMonth() + 1); renderOma(); });
$('cal').addEventListener('click', (e) => {
  const b = e.target.closest('[data-d]'); if (!b) return;
  const ds = b.dataset.d, on = tripsOn(ds);
  if (on.length) {
    sheet(fmt(ds), 'Simba ist bei Oma.', on.map(([, x]) => `<p>${esc(span(x))}${x.notiz ? ': ' + esc(x.notiz) : ''}<br><span class="note">Eingetragen von ${esc(x.by || 'jemandem')}</span></p>`).join('')
      + '<div class="row"><button type="button" class="btn ghost" id="shNo">Schließen</button></div>');
    $('shNo').onclick = close;
    return;
  }
  $('omaVon').value = ds;
  if (!$('omaBis').value || $('omaBis').value < ds) $('omaBis').value = ds;
  $('omaForm').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  $('omaBis').focus();
});
$('omaForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const von = $('omaVon').value, bis = $('omaBis').value, notiz = $('omaNote').value.trim(), msg = $('omaMsg');
  msg.className = 'note';
  if (!okD(von) || !okD(bis)) { msg.textContent = 'Bitte beide Daten auswählen.'; return; }
  if (bis < von) { msg.textContent = '„Bis“ darf nicht vor „Von“ liegen.'; return; }
  try {
    const id = await rpc('simba_oma_add', { p_code: code, p_von: von, p_bis: bis, p_notiz: notiz });
    if (!id) { msg.textContent = 'Speichern hat nicht geklappt.'; return; }
    trips[id] = { von, bis, notiz, by: me };
    $('omaForm').reset(); msg.textContent = 'Eingetragen. Alle sehen es jetzt.';
    month = parseD(von); month.setDate(1); renderOma();
  } catch (x) { fail(msg, x); }
});
$('trips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-del]'); if (!b) return;
  const id = b.dataset.del, x = trips[id]; if (!x) return;
  sheet('Oma-Termin löschen?', span(x),
    '<div class="row"><button type="button" class="btn red" id="shYes">Löschen</button><button type="button" class="btn ghost" id="shNo">Behalten</button></div>');
  $('shNo').onclick = close;
  $('shYes').onclick = async () => {
    close();
    try { await rpc('simba_oma_delete', { p_code: code, p_id: id }); delete trips[id]; renderOma(); }
    catch (x2) { fail($('omaMsg'), x2); }
  };
});

// ---------- Ansichten, Login ----------
function route() {
  const oma = location.hash === '#oma';
  $('v-tropfen').hidden = oma; $('v-oma').hidden = !oma;
  $('navT').removeAttribute('aria-current'); $('navO').removeAttribute('aria-current');
  (oma ? $('navO') : $('navT')).setAttribute('aria-current', 'page');
  if (oma) renderOma();
}
function renderAll() { render(); if (location.hash === '#oma') renderOma(); }
addEventListener('hashchange', route);

function showApp(on) {
  $('app').hidden = !on; $('nav').hidden = !on; $('meBtn').hidden = !on; $('login').hidden = on;
  if (!on) { $('banner').className = ''; $('banner').textContent = 'Bitte anmelden.'; }
}
function logout(msg) {
  code = null; me = null; loaded = false; gaben = {}; trips = {};
  try { localStorage.removeItem(CODE_KEY); } catch (e) { /* ignore */ }
  showApp(false);
  $('loginMsg').textContent = msg || '';
}
$('meBtn').addEventListener('click', () => {
  sheet('Abmelden?', 'Du brauchst danach deinen Login-Code, um wieder hineinzukommen.',
    '<div class="row"><button type="button" class="btn" id="shYes">Abmelden</button><button type="button" class="btn ghost" id="shNo">Abbrechen</button></div>');
  $('shYes').onclick = () => { close(); logout(); };
  $('shNo').onclick = close;
});
$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const c = $('code').value.trim().toLowerCase(), msg = $('loginMsg');
  msg.className = 'note';
  if (!c) return;
  msg.textContent = 'Einen Moment …';
  try {
    const r = await rpc('simba_login', { p_code: c });
    if (!r) { msg.className = 'note err'; msg.textContent = 'Diesen Code gibt es nicht. Bitte nochmal prüfen.'; return; }
    code = c; me = String(r.name);
    try { localStorage.setItem(CODE_KEY, c); } catch (x) { /* ignore */ }
    $('code').value = ''; msg.textContent = '';
    showApp(true); render(); route(); refresh();
  } catch (x) { msg.className = 'note err'; msg.textContent = 'Anmelden hat nicht geklappt. Bist du online? Bitte nochmal versuchen.'; }
});

if (!CONFIG.supabaseUrl || !CONFIG.supabaseKey) {
  $('banner').textContent = 'Die Datenbank ist noch nicht eingerichtet (config.js).';
} else if (code) {
  showApp(true); render(); route(); refresh();
} else {
  showApp(false); render();
}
setInterval(() => { if (code) { renderAll(); refresh(); } }, POLL_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden && code) { renderAll(); refresh(); } });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* offline-Modus ist optional */ });
}
}
