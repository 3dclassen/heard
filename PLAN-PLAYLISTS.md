# HEARD — Plan: SoundCloud-Playlists

Stand: 29.11.2026. Ergänzt PLAN-2027.md.

## Ziel
In SoundCloud Tracks in eine Playlist speichern → HEARD zeigt dieselbe Playlist, mit Sternen
und Kommentaren. Antippen startet den Track in SoundCloud. Anfangs privat pro Nutzer,
Crew-Teilen später und nur auf Wunsch.

## Was getestet ist
- Privater Teilen-Link (13 Tracks): Der offizielle Player (Widget API, `getSounds`) liefert alle
  13 mit Titel, Länge und Link. Kein API-Schlüssel, kein Server.
- oEmbed liefert zum privaten Link die Playlist-ID, den Titel und das `secret_token`.
- Der Player braucht für private Playlists die Form `api.soundcloud.com/playlists/<ID>` + `secret_token`
  (mit dem normalen Link kamen 0 Tracks).

- Große Playlist (47 Tracks): alle 47 Einträge kommen an, aber **nur 20 mit Titel und Link**, auch nach
  40 s. Die übrigen lädt der Player erst, wenn man zu ihnen springt (`skip(i)` + `pause()`, stumm):
  so waren nach 17 s alle 47 vollständig (getestet im Desktop-Browser).
- Ersatzweg je Track: oEmbed mit `api.soundcloud.com/tracks/<ID>?secret_token=…` liefert Titel und
  Urheber (keine Länge).
- oEmbed ist direkt aus dem Browser abrufbar (CORS offen).
- Handy-Kurzlink `on.soundcloud.com/…` (aus dem geteilten Text): oEmbed löst ihn direkt auf, inkl.
  Playlist-ID und `secret_token`. Beim Einfügen die URL aus dem Text herausziehen.
- Playlist-Link auf dem Handy angetippt: SoundCloud-App öffnet nach Bestätigung.

**Folge für den Bau:** Details werden einmal geladen und gespeichert; beim Sync nur neue Track-IDs
nachladen. Fortschritt anzeigen.

## Etappe 0 — offene Risiken klären (vor dem Bauen)
| Frage | Wenn nein |
|---|---|
| Klappt das Nachladen per `skip` auch auf dem iPhone (Autoplay gesperrt)? | oEmbed je Track |
| Zählt das Springen als Wiedergabe oder startet hörbar Ton? | oEmbed je Track |
| Läuft der versteckte Player in der installierten iPhone-App? | Sync nur über sichtbaren Player |
| Öffnet ein Track-Link die SoundCloud-App (iOS + Android)? Auch private Tracks? | Hinweis in der App |

## Etappe 1 — privater Prototyp (gebaut, v0.32; auf dem Handy getestet, läuft)
**Daten (nur für den Besitzer lesbar):**
- `users/{uid}/playlists/{scPlaylistId}`: `title`, `secret_token`, `source_url`, `tracks[]`
  (`id`, `title`, `uploader`, `duration`, `url`), `synced_at`
- `users/{uid}/track_notes/{scTrackId}`: `rating`, `comment`, `listened`, `updated_at`

Bewertungen hängen am Track, nicht an der Playlist: Sie gelten in jeder Playlist und bleiben,
wenn ein Track entfernt wird.

**Security Rules:**
```
match /users/{uid}/playlists/{id}   { allow read, write: if request.auth != null && request.auth.uid == uid; }
match /users/{uid}/track_notes/{id} { allow read, write: if request.auth != null && request.auth.uid == uid; }
```
Die bestehende Collection `ratings` wird nicht benutzt (die kann jeder angemeldete Nutzer lesen).

**App:** neue Seite `playlists.html` + `js/playlists.js` + `js/soundcloud.js` (Link auflösen, Tracks lesen).
- Playlist per Link hinzufügen und entfernen
- Trackliste mit Sternen, Kommentar, "reingehört", Filter und Sortierung
- Tipp auf den Track öffnet SoundCloud
- Neue Dateien in `STATIC_ASSETS`, Version erhöhen, DE/EN-Texte

**Sync:** beim Öffnen und per Knopf. Kein Hintergrund-Sync.
Wichtig: Ein leeres oder unvollständiges Ergebnis überschreibt nie den gespeicherten Stand.

**Offline:** letzter Stand aus dem lokalen Cache, Bewertungen in die Warteschlange. Der Player
wird nur online geladen und darf den App-Start nie blockieren.

## DJs und Festivals verknüpfen (gebaut, v0.33)
- Playlist: Hinweis je Track ("FARSEER · MODEM 2026 · hat gespielt"), Zusammenfassung je Festival,
  Filter "Auf Festivals". Im Track-Panel Sprung zum Artist und "Passt nicht".
- Lineup: "♫ n" an der Artist-Karte, im Panel die Tracks aus den eigenen Playlists.
- Gilt für alle Festivals in HEARD. Logik in `js/dj-match.js`, Laden/Cache in `js/lineups.js`
  (Lineups höchstens alle 12 Stunden neu).
- Erkennung: eigenes SoundCloud-Profil des Artists oder Name im Titel/Uploader. Namenstreffer können
  danebenliegen; ausgeblendete stehen in `track_notes/{id}.dj_hidden` (keine neuen Regeln nötig).
- "spielt"/"hat gespielt" kommt aus `date_end` des Festivals. `modem-2026` und `moyn-2026` haben
  kein Datum; dort gilt: ab Oktober ist die Saison des Jahres vorbei.
- Offen: Anzeige auch im Timetable.

## Etappe 2 — Komfort
- "Neu seit letztem Besuch" markieren
- Zeitmarken werden nicht gebraucht (entschieden 29.11.2026)

## Etappe 3 — Teilen mit der Crew (optional)
- Schalter pro Playlist, Standard aus
- Eigene Struktur mit Regeln nur für Crew-Mitglieder. Den geheimen Link sehen dann auch sie:
  vor dem Einschalten deutlich darauf hinweisen.

## Später
- YouTube Music als zweite Quelle. Deshalb Quelle (`source: 'soundcloud'`) in den Daten mitführen
  und das Auslesen in einem eigenen Modul kapseln.

## Reihenfolge im Gesamtprojekt
Vorschlag: Etappe 0 + 1 im Dezember/Januar, vor Crew-Match. Der iPhone-Offline-Test aus
PLAN-2027.md bleibt vorrangig.

## Offene Fragen
- Reihenfolge wie in SoundCloud, oder eigene Sortierung als Standard?
