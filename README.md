# Simba

**App öffnen: [silas2606.github.io/Simba](https://silas2606.github.io/Simba/)**

Familien-App für unseren Hund Simba, gemacht fürs Handy:

- **Augentropfen:** Sorte 1 dreimal täglich (8, 14, 20 Uhr), Sorte 2 zweimal täglich und immer eine Stunde später als Sorte 1 (9 und 21 Uhr). Wer tropft, tippt auf die Gabe und wird mit Name und Uhrzeit eingetragen. Fällige Gaben werden gelb, vergessene rot. Darunter eine Tabelle der letzten 7 Tage und wer wie oft getropft hat. Sorten-Namen und Uhrzeiten lassen sich unter *Einstellungen* ändern.
- **Bei Oma:** Monatskalender, in den jeder einträgt, wann Simba bei Oma ist (von, bis, Notiz).

Die Daten liegen in einem eigenen Supabase-Projekt (`poimcgtiggtaopgmuzgr`, Tabellen `simba_*`).

## Einrichten (einmalig)

1. **Datenbank:** Im Supabase-Dashboard links **SQL Editor** öffnen, den Inhalt von [`supabase/setup.sql`](supabase/setup.sql) einfügen und **Run** klicken. Am Ende zeigt Supabase eine Tabelle mit den Login-Codes für Mama, Papa, Mila und Silas (z. B. `mama-3f9a`). Mehrfaches Ausführen ist unschädlich: Logins werden nur beim ersten Mal angelegt, solange noch keine da sind.
2. **Online stellen:** Auf GitHub *Settings → Pages → Deploy from a branch → `main` / root*. Die App läuft dann unter [silas2606.github.io/Simba](https://silas2606.github.io/Simba/).
3. **Codes verteilen:** Jedem seinen Code und den Link schicken.

## Aufs Handy

- **Android (Chrome):** Seite öffnen → Menü ⋮ → *App installieren*.
- **iPhone (Safari):** Seite öffnen → Teilen → *Zum Home-Bildschirm*.

Danach einmal mit dem eigenen Login-Code anmelden. Die App merkt sich die Anmeldung.

## Push-Erinnerungen (optional)

Ist eine Gabe 30 Minuten nach ihrer Uhrzeit noch nicht eingetragen, bekommen alle, die Erinnerungen eingeschaltet haben, eine Nachricht aufs Handy. Ist sie eine Stunde nach der Kulanzzeit (Einstellungen, Standard 60 Min.) immer noch offen, kommt eine zweite. An Tagen, an denen Simba bei Oma ist, kommt nichts. Gerechnet wird in deutscher Zeit, auch bei Sommer-/Winterzeit.

Einrichten (einmalig, nach `setup.sql`):

1. **Datenbank:** Im **SQL Editor** den Inhalt von [`supabase/push.sql`](supabase/push.sql) einfügen und **Run** klicken. Das legt die Tabellen `simba_push_*` an und einen Zeitplan, der alle 10 Minuten nachschaut.
2. **Edge Function:** Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**. Name genau `simba-push-reminder`, den Inhalt von [`supabase/functions/simba-push-reminder/index.ts`](supabase/functions/simba-push-reminder/index.ts) einfügen, **Deploy**. Danach in den Einstellungen der Function **Verify JWT** (bzw. *Enforce JWT verification*) **ausschalten**. Mit der Supabase-CLI geht es auch so: `supabase functions deploy simba-push-reminder --no-verify-jwt --project-ref poimcgtiggtaopgmuzgr`.
3. **10 Minuten warten:** Beim ersten Lauf erzeugt die Function die Schlüssel für Push-Nachrichten selbst und speichert sie in `simba_push_config`. Geheimnisse musst du nirgends eintragen.
4. **Am Handy:** App öffnen → unter *Erinnerungen* auf **Erinnerungen einschalten** tippen und Mitteilungen erlauben → **Test-Nachricht**. Jeder macht das auf seinem eigenen Handy.

Hinweise:
- **iPhone:** Push geht nur, wenn die App über *Teilen → Zum Home-Bildschirm* installiert ist und von dort geöffnet wird (ab iOS 16.4).
- **Zeiten ändern:** Wann erinnert wird, steht oben in `index.ts` (`ERSTE_NACH_MIN`, `NACHFASS_NACH_GRACE_MIN`, `NICHT_BEI_OMA`). Nach einer Änderung die Function neu deployen.
- **Prüfen:** Supabase → Edge Functions → `simba-push-reminder` → **Logs**. In der Tabelle `simba_push_log` steht, welche Erinnerung wann an wie viele Geräte ging.
- **Abschalten für alle:** Im SQL Editor `select cron.unschedule('simba-push-reminder');` ausführen.

## Logins verwalten

Supabase → **Table Editor** → Tabelle `simba_accounts`:
- *Neuer Login:* **Insert row** mit `code` (klein geschrieben, z. B. `oma-8k2d`) und `name` (z. B. `Oma`).
- *Name ändern:* `name` in der Zeile ändern. Alte Einträge behalten den alten Namen.
- *Login entfernen:* Zeile löschen.

**Sicherheit:** Der Login-Code ist das Passwort. Wer ihn kennt, kann Tropfen und Oma-Termine eintragen und löschen, aber keine Logins sehen oder anlegen. Die App kann die Tabellen nicht direkt lesen, nur über die Funktionen `simba_*`, die den Code prüfen.

## Lokal testen

`python3 -m http.server` im Repo-Ordner starten und `http://localhost:8000` öffnen.
