// Push-Erinnerungen: Ein-/Ausschalten pro Gerät.
// Fügt in der Augentropfen-Ansicht (vor den Einstellungen) einen Bereich "Erinnerungen" ein.
// Eingebunden in index.html nach app.js:  <script src="push/push-client.js"></script>
//
// Ablauf: Erlaubnis fragen → Abo beim Browser holen (mit dem öffentlichen VAPID-Schlüssel
// aus simba_push_key) → per simba_push_subscribe mit dem Login-Code speichern.
// Der Versand passiert in der Edge Function simba-push-reminder.
'use strict';
{
const CONFIG = window.SIMBA_CONFIG || {};
const CODE_KEY = 'simba-code';
const BASE = String(CONFIG.supabaseUrl || '').replace(/\/+$/, '');

const getCode = () => { try { return localStorage.getItem(CODE_KEY); } catch (e) { return null; } };

async function rpc(fn, args) {
  const headers = { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey };
  if (!String(CONFIG.supabaseKey).startsWith('sb_')) headers.Authorization = `Bearer ${CONFIG.supabaseKey}`;
  const res = await fetch(`${BASE}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(args) });
  if (!res.ok) throw new Error(`Supabase ${fn}: ${res.status}`);
  return res.status === 204 ? null : res.json();
}

function keyBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

async function currentSub() {
  if (!supported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

async function einschalten() {
  const code = getCode();
  if (!code) throw new Error('Bitte zuerst anmelden.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Ohne Erlaubnis für Mitteilungen geht es nicht.');
  const key = await rpc('simba_push_key', {});
  if (!key) throw new Error('Die Erinnerungen sind auf dem Server noch nicht eingerichtet. Bitte Silas fragen.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    // Abo mit altem Schlüssel? Dann neu anlegen.
    const old = sub.options && sub.options.applicationServerKey;
    if (old && btoa(String.fromCharCode(...new Uint8Array(old))) !== btoa(String.fromCharCode(...keyBytes(key)))) {
      await sub.unsubscribe(); sub = null;
    }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  const ok = await rpc('simba_push_subscribe', { p_code: code, p_sub: sub.toJSON(), p_agent: navigator.userAgent });
  if (!ok) throw new Error('Speichern hat nicht geklappt. Stimmt der Login-Code?');
}

async function ausschalten() {
  const sub = await currentSub();
  if (!sub) return;
  const code = getCode();
  if (code) { try { await rpc('simba_push_unsubscribe', { p_code: code, p_endpoint: sub.endpoint }); } catch (e) { /* offline */ } }
  await sub.unsubscribe();
}

async function testen() {
  const res = await fetch(`${BASE}/functions/v1/simba-push-reminder`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ test_code: getCode() }),
  });
  const r = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(r.error || `Fehler ${res.status}`);
  if (!r.sent) throw new Error('Für dich ist kein Gerät angemeldet. Bitte aus- und wieder einschalten.');
}

// Beim Öffnen: ein vorhandenes Abo erneut speichern (falls der Browser es erneuert hat)
async function sync() {
  const code = getCode(), sub = await currentSub();
  if (code && sub && Notification.permission === 'granted') {
    try { await rpc('simba_push_subscribe', { p_code: code, p_sub: sub.toJSON(), p_agent: navigator.userAgent }); } catch (e) { /* offline */ }
  }
}

// ---------- Oberfläche ----------
const box = document.createElement('section');
box.id = 'push';
box.innerHTML = '<h2>Erinnerungen</h2><p class="note" id="pushText"></p><div class="row" id="pushBtns"></div><p class="note" id="pushMsg"></p>';
const anchor = document.getElementById('setup');
if (anchor) anchor.before(box);

const el = (id) => document.getElementById(id);
function btn(label, cls, fn) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn' + (cls ? ' ' + cls : ''); b.textContent = label;
  b.addEventListener('click', async () => {
    b.disabled = true; el('pushMsg').className = 'note'; el('pushMsg').textContent = 'Einen Moment …';
    try { const m = await fn(); el('pushMsg').textContent = m || ''; }
    catch (e) { el('pushMsg').className = 'note err'; el('pushMsg').textContent = e.message || String(e); }
    b.disabled = false; render();
  });
  return b;
}

async function render() {
  if (!anchor) return;
  const text = el('pushText'), btns = el('pushBtns');
  btns.replaceChildren();
  if (isIOS() && !standalone()) {
    text.textContent = 'Auf dem iPhone kommen Erinnerungen nur, wenn Simba auf dem Home-Bildschirm liegt: unten auf Teilen tippen, dann "Zum Home-Bildschirm". Danach die App von dort öffnen und hier einschalten.';
    return;
  }
  if (!supported()) { text.textContent = 'Dieser Browser kann leider keine Push-Nachrichten empfangen.'; return; }
  if (Notification.permission === 'denied') {
    text.textContent = 'Mitteilungen sind für Simba blockiert. Du kannst sie in den Einstellungen des Handys (oder des Browsers) wieder erlauben.';
    return;
  }
  const sub = await currentSub();
  if (sub && Notification.permission === 'granted') {
    text.textContent = 'An auf diesem Gerät. Du bekommst eine Nachricht, wenn Tropfen 30 Minuten nach der Uhrzeit noch nicht eingetragen sind, und noch eine, wenn sie dann immer noch fehlen.';
    btns.append(btn('Test-Nachricht', 'ghost', async () => { await testen(); return 'Gesendet. Kommt sie an?'; }),
      btn('Ausschalten', 'ghost', async () => { await ausschalten(); return 'Ausgeschaltet.'; }));
  } else {
    text.textContent = 'Lass dich aufs Handy erinnern, wenn Tropfen fällig sind und noch niemand sie eingetragen hat.';
    btns.append(btn('Erinnerungen einschalten', '', async () => { await einschalten(); return 'Eingeschaltet.'; }));
  }
}

render();
sync();
}
