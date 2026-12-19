# Simba – Hinweise für Claude

- Statische Web-App ohne Build: `index.html`, `style.css`, `app.js`, `config.js`, `sw.js`, `manifest.webmanifest`. Läuft auf GitHub Pages.
- Sprache der App und der Doku: Deutsch.
- Daten nur über Supabase-RPCs `simba_*` (siehe `supabase/setup.sql`); die Tabellen sind für `anon` gesperrt. Neue Funktionen dort anlegen und `setup.sql` wiederholbar halten (`create or replace`, `if not exists`).
- Werte aus der Datenbank immer escapen (`esc()`) oder mit `textContent` setzen.
- Bei Änderungen an gecachten Dateien `CACHE` in `sw.js` hochzählen.
