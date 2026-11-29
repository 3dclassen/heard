// ── HEARD — SoundCloud auslesen (ohne API-Schlüssel) ──
// Nutzt nur öffentliche Wege: oEmbed (Link → Playlist-ID + secret_token) und den offiziellen
// Player (Widget API → Trackliste). Alles Quellenspezifische bleibt in diesem Modul, damit
// später z.B. YouTube Music daneben passen kann.

const LINK_RE = /https?:\/\/(?:on\.|m\.|www\.)?soundcloud\.com\/[^\s"'<>]+/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Zieht den Link auch aus geteiltem Text ("Hör dir X an … https://on.soundcloud.com/…")
export function extractLink(text) {
  const match = String(text || '').match(LINK_RE);
  return match ? match[0].replace(/[).,!]+$/, '') : null;
}

// Nur echte SoundCloud-Adressen dürfen als Link in der Seite landen
export function safeUrl(url) {
  return url && /^https:\/\/(?:on\.|m\.|www\.)?soundcloud\.com\//i.test(url) ? url : null;
}

async function oembed(url) {
  const res = await fetch('https://soundcloud.com/oembed?format=json&url=' + encodeURIComponent(url));
  if (!res.ok) throw new Error('oembed ' + res.status);
  return res.json();
}

function stripAuthor(title, author) {
  const suffix = ' by ' + author;
  return author && title?.endsWith(suffix) ? title.slice(0, -suffix.length) : (title || '');
}

export async function resolvePlaylist(link) {
  const data = await oembed(link);
  const src = data.html?.match(/src="([^"]+)"/)?.[1];
  const params = src ? new URL(src).searchParams : null;
  const id = params?.get('url')?.match(/\/playlists\/(\d+)/)?.[1];
  if (!id) throw new Error('not-a-playlist');
  return {
    id,
    secret_token: params.get('secret_token') || '',
    title: stripAuthor(data.title, data.author_name),
    author: data.author_name || ''
  };
}

// ── Player (Widget API) ──

let apiPromise = null;
function loadWidgetApi() {
  if (window.SC?.Widget) return Promise.resolve();
  apiPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://w.soundcloud.com/player/api.js';
    script.onload = resolve;
    script.onerror = () => { apiPromise = null; script.remove(); reject(new Error('widget-api')); };
    document.head.appendChild(script);
  });
  return apiPromise;
}

function toTrack(sound) {
  let url = sound.permalink_url || null;
  if (url && sound.sharing === 'private' && sound.secret_token && !url.includes(sound.secret_token)) {
    url += '/' + sound.secret_token;
  }
  return {
    id:       String(sound.id),
    title:    sound.title || '',
    uploader: sound.user?.username || '',
    duration: sound.duration || 0,
    url,
    token:    sound.secret_token || ''
  };
}

/**
 * Liest alle Tracks einer Playlist.
 * known: bereits gespeicherte, vollständige Tracks — die werden nicht erneut nachgeladen.
 * Wirft, wenn nichts ankommt (damit nie ein leerer Stand gespeichert wird).
 */
export async function loadTracks({ id, secret_token }, known = [], onProgress = () => {}) {
  await loadWidgetApi();
  const frame = document.createElement('iframe');
  frame.allow = 'autoplay';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:600px;height:450px;border:0';
  const apiUrl = `https://api.soundcloud.com/playlists/${id}`;
  frame.src = 'https://w.soundcloud.com/player/?auto_play=false&url=' + encodeURIComponent(apiUrl)
    + (secret_token ? '&secret_token=' + encodeURIComponent(secret_token) : '');
  document.body.appendChild(frame);

  try {
    const widget = window.SC.Widget(frame);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('player-timeout')), 25000);
      widget.bind(window.SC.Widget.Events.READY, () => { clearTimeout(timer); resolve(); });
    });
    const getSounds = () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('player-timeout')), 8000);
      widget.getSounds(list => { clearTimeout(timer); resolve(list || []); });
    });

    await sleep(2000);
    let sounds = await getSounds();
    if (!sounds.length) { await sleep(4000); sounds = await getSounds(); }
    if (!sounds.length) throw new Error('empty');

    const cache = new Map(known.filter(t => t.title && t.url).map(t => [t.id, t]));
    const incomplete = s => !s.title && !cache.has(String(s.id));
    const total = sounds.length;
    const report = done => onProgress(done, total);
    const missing = sounds.map((s, i) => (incomplete(s) ? i : -1)).filter(i => i >= 0);
    report(total - missing.length);

    // Der Player lädt Details erst, wenn man den Track anspringt — stumm und sofort pausiert.
    widget.setVolume(0);
    for (let n = 0; n < missing.length; n++) {
      widget.skip(missing[n]);
      await sleep(600);
      widget.pause();
      report(total - missing.length + n + 1);
    }
    if (missing.length) { await sleep(3000); sounds = await getSounds(); }

    const tracks = [];
    for (const sound of sounds) {
      const trackId = String(sound.id);
      if (sound.title) { tracks.push(toTrack(sound)); continue; }
      if (cache.has(trackId)) { tracks.push(cache.get(trackId)); continue; }
      // Ersatzweg (z.B. wenn das Anspringen blockiert ist): Titel einzeln per oEmbed.
      // Ohne Direktlink — der wird beim nächsten Abgleich erneut versucht.
      const track = toTrack(sound);
      try {
        const data = await oembed(`https://api.soundcloud.com/tracks/${trackId}`
          + (sound.secret_token ? `?secret_token=${sound.secret_token}` : ''));
        track.title = stripAuthor(data.title, data.author_name);
        track.uploader = data.author_name || '';
      } catch { /* bleibt ohne Titel */ }
      tracks.push(track);
    }
    return tracks;
  } finally {
    frame.remove();
  }
}
