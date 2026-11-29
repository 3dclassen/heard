// ── HEARD — DJs in Playlist-Tracks wiedererkennen ──
// Verbindet Tracks mit den Lineups aller Festivals. Zwei Wege:
//  1. Profil: der Track liegt auf demselben SoundCloud-Profil wie der Artist (sehr sicher)
//  2. Name: der Artist steht im Uploader oder im Titel (kann danebenliegen → wegklickbar)
// Reine Logik ohne DOM und Firebase.

// Wörter, die um einen Namen herum stehen dürfen ("Viking Remix", "Farseer Live Set")
const NOISE = new Set(['remix', 'rmx', 'mix', 'edit', 'rework', 'bootleg', 'vip', 'version', 'original',
  'live', 'set', 'dj', 'premiere', 'official', 'music', 'records']);

// Trennt Titel/Uploader in die Stellen, an denen typischerweise ein Name steht
const SPLIT = /\s[-~]|[-~]\s|[–—|@()[\]{},:;/\\"“”]|\s(?:b2b|vs\.?|x|&|\+|and|feat\.?|ft\.?|by|pres\.?)(?=\s)/i;

export function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// "https://m.soundcloud.com/Name/track" → "name"
export function profileSlug(url) {
  const match = String(url || '').match(/^https?:\/\/(?:m\.|www\.)?soundcloud\.com\/([^/?#]+)/i);
  return match ? match[1].toLowerCase() : null;
}

// Als Erkennungsmerkmal taugt nur ein eigenes Profil: im Lineup sind teils einzelne Tracks
// auf fremden Kanälen oder Label-/Festivalseiten verlinkt — das ergäbe falsche Treffer.
function artistSlug(url) {
  const slug = profileSlug(url);
  if (!slug || /records|recordings|festival|label/.test(slug)) return null;
  const path = String(url).split(/[?#]/)[0].replace(/^https?:\/\/[^/]+\//i, '');
  return path.split('/').filter(Boolean).length === 1 ? slug : null;
}

// "A b2b B (MEX)" ist unter "A b2b B", "A" und "B" zu finden
function nameKeys(name) {
  const base = String(name || '').replace(/\([^)]*\)/g, ' ').replace(/\s+(?:live|dj set)\s*$/i, '');
  const parts = base.split(/\s+(?:b2b|vs\.?)\s+/i);
  const keys = [base, ...(parts.length > 1 ? parts : [])].map(normalize);
  return [...new Set(keys.filter(k => k.length >= 2))];
}

function festivalInfo(id, festival, today) {
  const year = Number(festival?.date_start?.slice(0, 4) || id.match(/(\d{4})$/)?.[1]) || 0;
  const name = (festival?.name || id).replace(/\s+Festival\b/i, '').replace(/\s*\d{4}\s*$/, '').trim();
  const now = today.toISOString().slice(0, 10);
  const nowYear = today.getFullYear();
  let status = 'unknown';
  if (festival?.date_end) status = festival.date_end < now ? 'past' : 'upcoming';
  // Ohne Datum: ab Oktober gilt die Saison des laufenden Jahres als vorbei
  else if (year && (year < nowYear || (year === nowYear && today.getMonth() >= 9))) status = 'past';
  else if (year > nowYear) status = 'upcoming';
  return { festivalId: id, festival: year ? `${name} ${year}` : name, year, status };
}

export function stageName(stage) {
  return String(stage || '').split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/**
 * artists:   [{ id, name, stage, festival_id, soundcloud_url }]
 * festivals: [{ id, name, date_start?, date_end? }]
 */
export function buildIndex(artists, festivals, today = new Date()) {
  const byName = new Map();   // key → { key, name, appearances[] }
  const bySlug = new Map();   // SoundCloud-Profil → Set<key>
  const byId = new Map(festivals.map(f => [f.id, f]));

  for (const artist of artists) {
    const keys = nameKeys(artist.name);
    if (!keys.length) continue;
    const appearance = {
      artistId: artist.id,
      stage: artist.stage || '',
      lineupName: artist.name,
      ...festivalInfo(artist.festival_id || '', byId.get(artist.festival_id), today)
    };
    // Bei B2B bekommt jeder Einzelname den Auftritt, angezeigt mit seinem Teilnamen
    const parts = artist.name.split(/\s+(?:b2b|vs\.?)\s+/i);
    for (const key of keys) {
      let entry = byName.get(key);
      if (!entry) {
        const label = parts.find(p => normalize(p.replace(/\([^)]*\)/g, ' ')) === key) || artist.name;
        entry = { key, name: label.trim(), appearances: [] };
        byName.set(key, entry);
      }
      if (!entry.appearances.some(a => a.artistId === artist.id)) entry.appearances.push(appearance);
    }
    const slug = artistSlug(artist.soundcloud_url);
    if (slug) {
      if (!bySlug.has(slug)) bySlug.set(slug, new Set());
      bySlug.get(slug).add(keys[0]);
    }
  }

  for (const entry of byName.values()) {
    entry.appearances.sort((a, b) =>
      (b.status === 'upcoming') - (a.status === 'upcoming') || b.year - a.year);
  }
  // Mehrteilige Namen dürfen auch mitten im Text stehen
  const phrases = [...byName.keys()].filter(k => k.includes(' ') && k.length >= 7);
  return { byName, bySlug, phrases };
}

// Alle Schreibweisen eines Textstücks: ganz, und ohne Füllwörter vorne/hinten
function variants(segment) {
  const words = normalize(segment).split(' ').filter(Boolean);
  const out = [];
  let from = 0, to = words.length;
  while (from < to) {
    out.push(words.slice(from, to).join(' '));
    if (NOISE.has(words[to - 1])) to--;
    else if (NOISE.has(words[from])) from++;
    else break;
  }
  return out;
}

/**
 * Liefert die erkannten DJs eines Tracks: [{ key, name, appearances, via: 'profile'|'name' }]
 * hidden: vom Nutzer als "passt nicht" markierte Schlüssel
 */
export function matchTrack(track, index, hidden = []) {
  const found = new Map();
  const add = (key, via) => {
    if (found.has(key) || hidden.includes(key) || !index.byName.has(key)) return;
    found.set(key, { ...index.byName.get(key), via });
  };

  index.bySlug.get(profileSlug(track.url))?.forEach(key => add(key, 'profile'));

  const title = String(track.title || '');
  const uploader = String(track.uploader || '');
  const titleSegments = title.split(SPLIT);
  const segments = [
    ...[uploader, ...uploader.split(SPLIT)].map(s => ({ s, artistSpot: true })),
    ...titleSegments.map((s, i) => ({ s, artistSpot: i === 0 || /\b(?:remix|rmx|edit|rework)\b/i.test(s) })),
    { s: title, artistSpot: false }
  ];
  for (const { s, artistSpot } of segments) {
    for (const key of variants(s)) {
      // Sehr kurze Namen ("OC", "Tao") nur dort, wo wirklich ein Künstlername steht
      if (key.length > 3 || artistSpot) add(key, 'name');
    }
  }

  const text = ` ${normalize(title)} | ${normalize(uploader)} `;
  for (const key of index.phrases) {
    if (text.includes(` ${key} `)) add(key, 'name');
  }

  // Wurde der ganze B2B-Name erkannt, die Einzelnamen nicht doppelt zeigen
  const matches = [...found.values()];
  return matches.filter(m => !matches.some(o => o !== m && ` ${o.key} `.includes(` ${m.key} `)
    && m.appearances.every(a => o.appearances.some(b => b.artistId === a.artistId))));
}

/**
 * Andersherum: welche Playlist-Tracks gehören zu welchem Artist?
 * Liefert Map artistId → [{ track, playlist }] (jeder Track nur einmal)
 */
export function tracksByArtist(playlists, notes, index) {
  const result = new Map();
  const seen = new Set();
  for (const playlist of playlists) {
    for (const track of playlist.tracks || []) {
      if (seen.has(track.id)) continue;
      seen.add(track.id);
      for (const match of matchTrack(track, index, notes[track.id]?.dj_hidden || [])) {
        for (const { artistId } of match.appearances) {
          if (!result.has(artistId)) result.set(artistId, []);
          if (!result.get(artistId).some(e => e.track.id === track.id)) {
            result.get(artistId).push({ track, playlist });
          }
        }
      }
    }
  }
  return result;
}
