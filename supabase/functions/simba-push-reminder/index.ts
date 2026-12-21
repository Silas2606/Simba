// Simba: Push-Erinnerungen für Augentropfen.
//
// Wird alle 10 Minuten von pg_cron aufgerufen (siehe supabase/push.sql).
// Prüft in Ortszeit Europe/Berlin, ob eine Gabe aus dem Plan überfällig und noch nicht
// in simba_gaben eingetragen ist, und schickt dann eine Push-Nachricht an alle Handys,
// die Erinnerungen eingeschaltet haben.
//
// Beim Deployen "Verify JWT" ausschalten: Der Aufruf wird stattdessen über das
// Cron-Passwort aus simba_push_config geprüft.
//
// Zusätzlich: POST {"test_code": "<login-code>"} schickt eine Test-Nachricht an die
// Geräte dieser Person (für den Knopf "Test-Nachricht" in der App).

import { createClient } from 'jsr:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const TZ = 'Europe/Berlin';
const APP_URL = 'https://silas2606.github.io/Simba/';

// Wann wird erinnert? Minuten nach der geplanten Uhrzeit.
const ERSTE_NACH_MIN = 30;           // Stufe 1: "noch nicht eingetragen"
const NACHFASS_NACH_GRACE_MIN = 60;  // Stufe 2: so viele Minuten nach der Kulanzzeit aus dem Plan
const FENSTER_MIN = 60;              // Verpasste Zeitpunkte (z. B. Server war aus) nicht nachholen
const NICHT_BEI_OMA = true;          // Keine Erinnerungen an Tagen, an denen Simba bei Oma ist

const DEF_PLAN = {
  drops: [
    { id: 'a', name: 'Sorte 1', times: ['08:00', '14:00', '20:00'] },
    { id: 'b', name: 'Sorte 2', times: ['09:00', '21:00'] },
  ],
  grace: 60,
};

type Drop = { id: string; name: string; times: string[] };
type Plan = { drops: Drop[]; grace: number };

const okTime = (s: string) => /^\d{1,2}:\d{2}$/.test(s) && +s.split(':')[0] < 24 && +s.split(':')[1] < 60;
const normT = (s: string) => { const [H, M] = s.split(':'); return String(+H).padStart(2, '0') + ':' + M; };
const minutes = (t: string) => { const [H, M] = t.split(':').map(Number); return H * 60 + M; };

// Gleiche Regeln wie cleanPlan() in app.js
function cleanPlan(p: any): Plan {
  if (!p || !Array.isArray(p.drops) || p.drops.length !== 2) return DEF_PLAN;
  return {
    drops: p.drops.map((x: any, j: number) => ({
      id: j ? 'b' : 'a',
      name: String(x?.name || DEF_PLAN.drops[j].name),
      times: (Array.isArray(x?.times) ? x.times : []).map(String).filter(okTime).map(normT),
    })),
    grace: Number(p.grace) || 60,
  };
}

// Heutiges Datum (YYYY-MM-DD) und Minuten seit Mitternacht in Berlin
function berlinNow(d = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, min: +parts.hour * 60 + +parts.minute };
}

// Welche Erinnerungen sind jetzt dran? (reine Funktion, damit sie sich testen lässt)
export function faellig(plan: Plan, day: string, nowMin: number, eingetragen: Set<string>) {
  const out: { slot_key: string; stufe: number; name: string; tm: string }[] = [];
  for (const dr of plan.drops) {
    dr.times.forEach((tm, i) => {
      const slot_key = `${day}_${dr.id}_${i}`;
      if (eingetragen.has(slot_key)) return;
      const late = nowMin - minutes(tm);
      const stufen: [number, number][] = [[1, ERSTE_NACH_MIN], [2, plan.grace + NACHFASS_NACH_GRACE_MIN]];
      for (const [stufe, ab] of stufen) {
        if (late >= ab && late < ab + FENSTER_MIN) out.push({ slot_key, stufe, name: dr.name, tm });
      }
    });
  }
  return out;
}

function text(items: { stufe: number; name: string; tm: string }[]) {
  const liste = items.map((x) => `${x.name} (${x.tm} Uhr)`).join(', ');
  const nachfass = items.every((x) => x.stufe === 2);
  const ist = items.length > 1 ? 'sind' : 'ist';
  return {
    title: nachfass ? 'Simba: Tropfen immer noch offen' : 'Simba: Tropfen noch offen',
    body: nachfass
      ? `${liste} ${ist} weiterhin nicht eingetragen. Wer kann gerade?`
      : `${liste} ${ist} noch nicht eingetragen. Schon getropft? Dann bitte kurz abhaken.`,
  };
}

// Die App ruft den Test aus dem Browser auf, darum CORS erlauben
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST erwartet' }, 405);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  const { data: cfg, error: cfgErr } = await db.from('simba_push_config').select('*').eq('id', 1).single();
  if (cfgErr || !cfg) return json({ error: 'simba_push_config fehlt. Wurde push.sql ausgeführt?' }, 500);

  // VAPID-Schlüssel beim ersten Lauf erzeugen und speichern
  if (!cfg.vapid_public || !cfg.vapid_private) {
    const keys = webpush.generateVAPIDKeys();
    const { error } = await db.from('simba_push_config')
      .update({ vapid_public: keys.publicKey, vapid_private: keys.privateKey, updated_at: new Date().toISOString() })
      .eq('id', 1).is('vapid_public', null);
    if (error) return json({ error: error.message }, 500);
    const { data: again } = await db.from('simba_push_config').select('*').eq('id', 1).single();
    Object.assign(cfg, again);
  }
  webpush.setVapidDetails(APP_URL, cfg.vapid_public, cfg.vapid_private);

  let body: any = {};
  try { body = await req.json(); } catch { /* leerer Body vom Cron */ }

  // Empfänger bestimmen: Test an eine Person, sonst Cron-Lauf an alle
  let empfaenger: string | null = null;
  let items: ReturnType<typeof faellig> = [];
  let nachricht: { title: string; body: string; tag?: string };

  if (body?.test_code) {
    const { data: who } = await db.from('simba_accounts').select('name')
      .eq('code', String(body.test_code).trim().toLowerCase()).maybeSingle();
    if (!who) return json({ error: 'Unbekannter Login-Code' }, 403);
    empfaenger = who.name;
    nachricht = { title: 'Simba', body: `Hallo ${who.name}, die Erinnerungen funktionieren auf diesem Gerät.`, tag: 'simba-test' };
  } else {
    if (req.headers.get('x-cron-secret') !== cfg.cron_secret) return json({ error: 'Nicht erlaubt' }, 401);

    const { day, min } = berlinNow();

    if (NICHT_BEI_OMA) {
      const { count } = await db.from('simba_oma').select('id', { count: 'exact', head: true })
        .lte('von', day).gte('bis', day);
      if (count) return json({ ok: true, day, skipped: 'Simba ist heute bei Oma' });
    }

    const [{ data: planRow }, { data: gaben }] = await Promise.all([
      db.from('simba_plan').select('plan').eq('id', 1).maybeSingle(),
      db.from('simba_gaben').select('slot_key').eq('day', day),
    ]);
    const plan = cleanPlan(planRow?.plan);
    const kandidaten = faellig(plan, day, min, new Set((gaben ?? []).map((g) => g.slot_key)));
    if (!kandidaten.length) return json({ ok: true, day, min, sent: 0 });

    // Erinnerungen "reservieren": nur was noch nicht im Protokoll steht, wird verschickt
    const { data: neu, error } = await db.from('simba_push_log')
      .upsert(kandidaten.map(({ slot_key, stufe }) => ({ slot_key, stufe })), {
        onConflict: 'slot_key,stufe', ignoreDuplicates: true,
      })
      .select('slot_key, stufe');
    if (error) return json({ error: error.message }, 500);
    const neuKeys = new Set((neu ?? []).map((r) => `${r.slot_key}#${r.stufe}`));
    items = kandidaten.filter((k) => neuKeys.has(`${k.slot_key}#${k.stufe}`));
    if (!items.length) return json({ ok: true, day, min, sent: 0 });
    nachricht = { ...text(items), tag: `simba-${day}-${min}` };
  }

  let q = db.from('simba_push_subscriptions').select('endpoint, p256dh, auth, name');
  if (empfaenger) q = q.eq('name', empfaenger);
  const { data: subs } = await q;

  let ok = 0;
  const payload = JSON.stringify({ ...nachricht, url: APP_URL });
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { TTL: 60 * 60, urgency: 'high' },
      );
      ok++;
      await db.from('simba_push_subscriptions').update({ last_ok_at: new Date().toISOString() }).eq('endpoint', s.endpoint);
    } catch (e: any) {
      // 404/410: Abo existiert nicht mehr (App gelöscht, Erlaubnis entzogen) → aufräumen
      if (e?.statusCode === 404 || e?.statusCode === 410) {
        await db.from('simba_push_subscriptions').delete().eq('endpoint', s.endpoint);
      } else {
        console.error('Push fehlgeschlagen', s.name, e?.statusCode, e?.body ?? e?.message);
      }
    }
  }));

  if (items.length) {
    await Promise.all(items.map((x) => db.from('simba_push_log').update({ gesendet: ok })
      .eq('slot_key', x.slot_key).eq('stufe', x.stufe)));
  }
  return json({ ok: true, sent: ok, devices: subs?.length ?? 0, items });
});
