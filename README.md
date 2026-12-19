# Simba

Familien-App für unseren Hund Simba, gemacht fürs Handy:

- **Augentropfen:** Eine Sorte 3× täglich, die andere 2× täglich. Wer tropft, tippt auf die Gabe und wird mit Name und Uhrzeit eingetragen. Fällige Gaben werden gelb, vergessene rot. Darunter eine Tabelle der letzten 7 Tage und wer wie oft getropft hat. Sorten-Namen und Uhrzeiten lassen sich unter *Einstellungen* ändern.
- **Bei Oma:** Monatskalender, in den jeder einträgt, wann Simba bei Oma ist (von, bis, Notiz).

Die Daten liegen in Supabase (dasselbe Projekt wie die Karteikarten-App, Tabellen `simba_*`).

## Einrichten (einmalig)

1. **Datenbank:** Im Supabase-Dashboard links **SQL Editor** öffnen, den Inhalt von [`supabase/setup.sql`](supabase/setup.sql) einfügen und **Run** klicken. Am Ende zeigt Supabase eine Tabelle mit den Login-Codes für Mama, Papa, Schwester und Silas (z. B. `mama-3f9a`). Mehrfaches Ausführen ist unschädlich und legt keine neuen Codes an.
2. **Online stellen:** Auf GitHub *Settings → Pages → Deploy from a branch → `main` / root*. Die App läuft dann unter `https://silas2606.github.io/Simba/`.
3. **Codes verteilen:** Jedem seinen Code und den Link schicken.

## Aufs Handy

- **Android (Chrome):** Seite öffnen → Menü ⋮ → *App installieren*.
- **iPhone (Safari):** Seite öffnen → Teilen → *Zum Home-Bildschirm*.

Danach einmal mit dem eigenen Login-Code anmelden. Die App merkt sich die Anmeldung.

## Logins verwalten

Supabase → **Table Editor** → Tabelle `simba_accounts`:
- *Neuer Login:* **Insert row** mit `code` (klein geschrieben, z. B. `oma-8k2d`) und `name` (z. B. `Oma`).
- *Name ändern:* `name` in der Zeile ändern. Alte Einträge behalten den alten Namen.
- *Login entfernen:* Zeile löschen.

**Sicherheit:** Der Login-Code ist das Passwort. Wer ihn kennt, kann Tropfen und Oma-Termine eintragen und löschen, aber keine Logins sehen oder anlegen. Die App kann die Tabellen nicht direkt lesen, nur über die Funktionen `simba_*`, die den Code prüfen.

## Lokal testen

`python3 -m http.server` im Repo-Ordner starten und `http://localhost:8000` öffnen.
