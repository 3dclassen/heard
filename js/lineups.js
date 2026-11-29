// ── HEARD — Lineups aller Festivals und Playlist-Stand (mit Offline-Cache) ──

import { getAllLineups } from './firebase.js';
import { isOnline } from './sync.js';
import { buildIndex } from './dj-match.js';

const KEY = 'heard_lineups';
const MAX_AGE = 12 * 60 * 60 * 1000;

function read() {
  try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; }
}

/**
 * Ruft onIndex sofort mit dem gespeicherten Stand auf und noch einmal,
 * wenn ein neuerer geladen wurde (höchstens alle 12 Stunden).
 */
export async function loadDjIndex(onIndex) {
  const cached = read();
  const emit = data => onIndex(buildIndex(data.artists, data.festivals));
  if (cached) emit(cached);
  if (!isOnline() || (cached && Date.now() - cached.at < MAX_AGE)) return;
  try {
    const { artists, festivals } = await getAllLineups();
    if (!artists.length) return;
    const data = {
      at: Date.now(),
      artists: artists.map(({ id, name, stage, festival_id, soundcloud_url }) =>
        ({ id, name, stage, festival_id, soundcloud_url })),
      festivals: festivals.map(({ id, name, date_start, date_end }) => ({ id, name, date_start, date_end }))
    };
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* Speicher voll */ }
    emit(data);
  } catch (err) {
    console.warn('[lineups] Laden fehlgeschlagen:', err);
  }
}

// Gleicher Speicherplatz, den playlists.js beschreibt
export function readPlaylistCache(uid) {
  try { return JSON.parse(localStorage.getItem(`heard_playlists_${uid}`)) || {}; } catch { return {}; }
}
