// ── HEARD — Playlists-Seite (playlists.html) ──
// Eigene SoundCloud-Playlists mit Sternen und Kommentaren. Alles liegt unter users/{uid}/…
// und ist nur für den Besitzer lesbar. Bewertungen hängen am Track, nicht an der Playlist.

import {
  onAuthChange, onPlaylistsChange, savePlaylist, deletePlaylist,
  onTrackNotesChange, saveTrackNote
} from './firebase.js';
import { isOnline } from './sync.js';
import { getCachedUser } from './offline-auth.js';
import { extractLink, safeUrl, resolvePlaylist, loadTracks } from './soundcloud.js';
import { matchTrack, stageName } from './dj-match.js';
import { loadDjIndex, readPlaylistCache } from './lineups.js';
import { setupNavMenu } from './nav-menu.js';
import { t, applyTranslations, setupLangToggle } from './i18n.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = {
  uid: null, readOnly: false,
  playlists: [], notes: {},
  openId: null, filter: 'all', sort: 'order',
  syncing: null,          // { id, done, total }
  synced: new Set(),      // in dieser Sitzung schon abgeglichen
  panelTrack: null, draft: null,
  djIndex: null,
  deepLink: new URLSearchParams(location.search),
  unsubscribers: []
};

// ── Lokaler Cache (Offline-Anzeige) ──

const cacheKey = () => `heard_playlists_${state.uid}`;
function writeCache() {
  try {
    localStorage.setItem(cacheKey(), JSON.stringify({ playlists: state.playlists, notes: state.notes }));
  } catch { /* Speicher voll — dann nur Firestore-Cache */ }
}

// ── Start ──

setupNavMenu();
setupLangToggle();
applyTranslations();
document.querySelectorAll('.lang-toggle-btn').forEach(b => b.addEventListener('click', render));

onAuthChange(user => {
  state.unsubscribers.forEach(u => u());
  state.unsubscribers = [];

  const cached = !user && !isOnline() ? getCachedUser() : null;
  if (!user && !cached) { window.location.href = './index.html'; return; }

  state.uid = user?.uid || cached.uid;
  state.readOnly = !user;
  const cache = readPlaylistCache(state.uid);
  state.playlists = cache.playlists || [];
  state.notes = cache.notes || {};
  state.openId = state.openId || state.deepLink.get('playlist');
  render();
  loadDjIndex(index => { state.djIndex = index; render(); openDeepLink(); });
  if (!user) return;

  state.unsubscribers = [
    onPlaylistsChange(state.uid, (list, fromCache) => {
      // Ein leerer Firestore-Cache darf den lokalen Stand nicht verdrängen
      if (!list.length && fromCache) return;
      state.playlists = list;
      writeCache(); render(); autoSync(); openDeepLink();
    }, showDbError),
    onTrackNotesChange(state.uid, (notes, fromCache) => {
      if (!Object.keys(notes).length && fromCache) return;
      state.notes = notes;
      writeCache(); render();
    }, showDbError)
  ];
});

function showDbError(err) {
  toast(t(err?.code === 'permission-denied' ? 'pl.err_rules' : 'pl.err_db'), 'error');
}

function toast(message, type = '') {
  const el = $('pl-toast');
  el.textContent = message;
  el.className = `toast show ${type}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.className = 'toast'; }, 5000);
}

// ── Hinzufügen / Abgleichen / Entfernen ──

function errorText(err) {
  if (err.message === 'not-a-playlist') return t('pl.err_not_playlist');
  if (err.message.startsWith('oembed')) return t('pl.err_link');
  return t('pl.err_load');
}

async function addPlaylist() {
  const link = extractLink($('pl-link')?.value);
  if (!link) return toast(t('pl.err_link'), 'error');
  if (!isOnline() || state.readOnly) return toast(t('pl.err_offline'), 'error');

  const button = $('pl-add');
  button.disabled = true;
  try {
    const info = await resolvePlaylist(link);
    const existing = state.playlists.find(p => p.id === info.id);
    const data = {
      source: 'soundcloud',
      title: info.title, author: info.author,
      secret_token: info.secret_token, source_url: link,
      tracks: existing?.tracks || []
    };
    if (!existing) state.playlists = [...state.playlists, { id: info.id, ...data }];
    await savePlaylist(state.uid, info.id, data);
    $('pl-link').value = '';
    state.openId = info.id;
    render();
    await syncPlaylist(info.id);
  } catch (err) {
    console.error('[playlists] Hinzufügen:', err);
    if (err.code) showDbError(err); else toast(errorText(err), 'error');
  } finally {
    button.disabled = false;
  }
}

function autoSync() {
  if (state.openId && !state.synced.has(state.openId)) syncPlaylist(state.openId);
}

async function syncPlaylist(id) {
  const playlist = state.playlists.find(p => p.id === id);
  if (!playlist || state.syncing || state.readOnly || !isOnline()) return;

  state.synced.add(id);
  state.syncing = { id, done: 0, total: 0 };
  render();
  try {
    const tracks = await loadTracks(playlist, playlist.tracks || [], (done, total) => {
      state.syncing = { id, done, total };
      renderStatus();
    });
    // Während des Ladens gelöscht? Dann nicht wieder anlegen.
    if (!state.playlists.some(p => p.id === id)) return;
    const synced_at = new Date().toISOString();
    state.playlists = state.playlists.map(p => (p.id === id ? { ...p, tracks, synced_at } : p));
    writeCache();
    savePlaylist(state.uid, id, { tracks, synced_at }).catch(showDbError);
  } catch (err) {
    console.error('[playlists] Abgleich:', err);
    toast(errorText(err), 'error');
  } finally {
    state.syncing = null;
    render();
  }
}

function removePlaylist(id) {
  if (state.readOnly || !confirm(t('pl.confirm_remove'))) return;
  state.playlists = state.playlists.filter(p => p.id !== id);
  state.openId = null;
  writeCache(); render();
  deletePlaylist(state.uid, id).catch(showDbError);
}

// ── DJs auf Festivals ──

const djMatches = track => (state.djIndex
  ? matchTrack(track, state.djIndex, state.notes[track.id]?.dj_hidden || []) : []);

const statusText = status => t(status === 'past' ? 'dj.played' : status === 'upcoming' ? 'dj.playing' : 'dj.lineup');

// Kurze Hinweise am Track: ein Chip je DJ und Festival, immer mit Namen
function djChips(matches) {
  return matches.flatMap(m => {
    const seen = new Set();
    return m.appearances.filter(a => !seen.has(a.festivalId) && seen.add(a.festivalId)).map(a =>
      `<span class="dj-chip ${a.status}">${esc(m.name)} · ${esc(a.festival)} · ${esc(statusText(a.status))}</span>`);
  }).join('');
}

// Je Festival: welche DJs aus dieser Trackliste stehen im Lineup?
function djSummary(tracks) {
  const festivals = new Map();
  for (const track of tracks) {
    for (const match of djMatches(track)) {
      for (const a of match.appearances) {
        if (!festivals.has(a.festivalId)) festivals.set(a.festivalId, { ...a, djs: new Set() });
        festivals.get(a.festivalId).djs.add(match.key);
      }
    }
  }
  return [...festivals.values()].sort((a, b) =>
    (b.status === 'upcoming') - (a.status === 'upcoming') || b.year - a.year);
}

const summaryLine = f =>
  `<span class="dj-chip ${f.status}">${esc(f.festival)}: ${f.djs.size} ${f.djs.size === 1 ? 'DJ' : 'DJs'} · ${esc(statusText(f.status))}</span>`;

function djPanelHtml(track) {
  const matches = djMatches(track);
  const hidden = state.notes[track.id]?.dj_hidden || [];
  return matches.map(m => `
    <div class="dj-box">
      <div class="dj-box-head">
        <strong>${esc(m.name)}</strong>
        <button class="dj-hide" data-hide="${esc(m.key)}" ${state.readOnly ? 'disabled' : ''}>${esc(t('dj.not_match'))}</button>
      </div>
      ${m.appearances.map(a => `
        <a class="dj-link" href="./index.html?festival=${encodeURIComponent(a.festivalId)}&artist=${encodeURIComponent(a.artistId)}">
          <span class="dj-chip ${a.status}">${esc(a.festival)} · ${esc(stageName(a.stage))} · ${esc(statusText(a.status))}</span> →
        </a>`).join('')}
      ${m.via === 'name' ? `<div class="dj-hint">${esc(t('dj.by_name'))}</div>` : ''}
    </div>`).join('')
    + (hidden.length && !state.readOnly ? `<button class="dj-hide" data-restore>${esc(t('dj.restore'))}</button>` : '');
}

function renderDjPanel(track) {
  const box = $('pl-dj');
  if (!box) return;
  box.innerHTML = djPanelHtml(track);
  box.querySelectorAll('[data-hide]').forEach(b => b.addEventListener('click', () =>
    setHidden(track, [...(state.notes[track.id]?.dj_hidden || []), b.dataset.hide])));
  box.querySelector('[data-restore]')?.addEventListener('click', () => setHidden(track, []));
}

// Sofort speichern, ohne die noch nicht gespeicherten Sterne/Kommentare anzufassen
function setHidden(track, dj_hidden) {
  const old = state.notes[track.id] || {};
  const note = { rating: old.rating || 0, listened: !!old.listened, comment: old.comment || '', dj_hidden };
  state.notes = { ...state.notes, [track.id]: note };
  writeCache(); render(); renderDjPanel(track);
  saveTrackNote(state.uid, track.id, note).catch(showDbError);
}

// ?playlist=…&track=… (Sprung aus dem Lineup)
function openDeepLink() {
  const trackId = state.deepLink.get('track');
  const playlist = state.playlists.find(p => p.id === state.openId);
  const track = playlist?.tracks?.find(tr => tr.id === trackId);
  if (!track) return;
  state.deepLink.delete('track');
  history.replaceState({}, '', location.pathname);
  openPanel(track, playlist);
}

// ── Anzeige ──

const stars = rating => [1, 2, 3, 4, 5]
  .map(n => `<span class="star ${n <= rating ? 'filled' : ''}">★</span>`).join('');
const minutes = ms => (ms ? `${Math.round(ms / 60000)} min` : '');

function render() {
  const root = $('pl-content');
  if (!root || !state.uid) return;
  const open = state.playlists.find(p => p.id === state.openId);
  if (open) renderPlaylist(root, open); else renderOverview(root);
}

function renderOverview(root) {
  const typed = $('pl-link')?.value || '';
  const items = [...state.playlists].sort((a, b) => a.title.localeCompare(b.title));
  root.innerHTML = `
    <h1 class="page-title">${esc(t('pl.title'))}</h1>
    ${state.readOnly ? `<p class="pl-hint">${esc(t('pl.read_only'))}</p>` : `
      <div class="pl-add">
        <input id="pl-link" class="text-input" type="text" placeholder="${esc(t('pl.link_placeholder'))}" value="${esc(typed)}">
        <button id="pl-add" class="btn-primary">${esc(t('pl.add'))}</button>
      </div>
      <p class="pl-hint">${esc(t('pl.private_hint'))}</p>`}
    <div class="artist-list">
      ${items.map(p => `
        <div class="artist-card pl-card" data-playlist="${esc(p.id)}">
          <div>
            <div class="artist-name">${esc(p.title)}</div>
            <div class="artist-meta">${esc(p.author)} · ${(p.tracks || []).length} Tracks</div>
            <div class="dj-chips">${djSummary(p.tracks || []).map(summaryLine).join('')}</div>
          </div>
        </div>`).join('') || `<div class="empty-state"><p>${esc(t('pl.empty'))}</p></div>`}
    </div>`;
  $('pl-add')?.addEventListener('click', addPlaylist);
  $('pl-link')?.addEventListener('keydown', e => { if (e.key === 'Enter') addPlaylist(); });
  root.querySelectorAll('[data-playlist]').forEach(el => el.addEventListener('click', () => {
    state.openId = el.dataset.playlist;
    render(); autoSync();
  }));
}

function renderPlaylist(root, playlist) {
  const rating = tr => state.notes[tr.id]?.rating || 0;
  let tracks = (playlist.tracks || []).map((tr, i) => ({ ...tr, position: i + 1 }));
  if (state.filter === 'unrated') tracks = tracks.filter(tr => !rating(tr));
  if (state.filter === 'rated')   tracks = tracks.filter(tr => rating(tr));
  if (state.filter === 'festival') tracks = tracks.filter(tr => djMatches(tr).length);
  if (state.sort === 'rating')    tracks.sort((a, b) => rating(b) - rating(a) || a.position - b.position);

  const pill = (group, value, label) =>
    `<button class="pill ${state[group] === value ? 'active' : ''}" data-${group}="${value}">${esc(label)}</button>`;

  root.innerHTML = `
    <button class="pl-back" id="pl-back">← ${esc(t('pl.title'))}</button>
    <h1 class="page-title">${esc(playlist.title)}</h1>
    <div class="pl-actions">
      <button class="btn-primary" id="pl-sync" ${state.syncing || state.readOnly ? 'disabled' : ''}>${esc(t('pl.sync'))}</button>
      <button class="btn-danger" id="pl-remove">${esc(t('pl.remove'))}</button>
    </div>
    <p class="pl-hint" id="pl-status"></p>
    <div class="dj-chips dj-summary">${djSummary(playlist.tracks || []).map(summaryLine).join('')}</div>
    <div class="filter-pills">
      ${pill('filter', 'all', t('filter.all'))}
      ${pill('filter', 'unrated', t('filter.unrated'))}
      ${pill('filter', 'rated', t('filter.rated'))}
      ${pill('filter', 'festival', t('pl.filter_festival'))}
    </div>
    <div class="filter-pills">
      ${pill('sort', 'order', t('pl.sort_order'))}
      ${pill('sort', 'rating', t('sort.rating_desc'))}
    </div>
    <div class="artist-list">
      ${tracks.map(tr => {
        const note = state.notes[tr.id] || {};
        return `
          <div class="artist-card pl-card" data-track="${esc(tr.id)}">
            <div class="pl-main">
              <div class="artist-name">${tr.position}. ${esc(tr.title || t('pl.unknown_track'))}</div>
              <div class="artist-meta">${esc(tr.uploader)} ${tr.duration ? '· ' + minutes(tr.duration) : ''} ${note.listened ? '· ✓' : ''}</div>
              <div class="dj-chips">${djChips(djMatches(tr))}</div>
              ${note.comment ? `<div class="card-comment own">${esc(note.comment)}</div>` : ''}
            </div>
            <div class="card-right"><div class="stars-mini">${stars(note.rating || 0)}</div></div>
          </div>`;
      }).join('') || `<div class="empty-state"><p>${esc(t(state.syncing ? 'loading.generic' : 'pl.no_tracks'))}</p></div>`}
    </div>`;

  renderStatus();
  $('pl-back').addEventListener('click', () => { state.openId = null; render(); });
  $('pl-sync').addEventListener('click', () => syncPlaylist(playlist.id));
  $('pl-remove').addEventListener('click', () => removePlaylist(playlist.id));
  root.querySelectorAll('[data-filter]').forEach(el => el.addEventListener('click', () => { state.filter = el.dataset.filter; render(); }));
  root.querySelectorAll('[data-sort]').forEach(el => el.addEventListener('click', () => { state.sort = el.dataset.sort; render(); }));
  root.querySelectorAll('[data-track]').forEach(el => el.addEventListener('click', () =>
    openPanel(playlist.tracks.find(tr => tr.id === el.dataset.track), playlist)));
}

function renderStatus() {
  const el = $('pl-status');
  const playlist = state.playlists.find(p => p.id === state.openId);
  if (!el || !playlist) return;
  if (state.syncing?.id === playlist.id) {
    const { done, total } = state.syncing;
    el.textContent = `${t('pl.syncing')} ${total ? `${done}/${total}` : ''}`;
  } else {
    el.textContent = playlist.synced_at
      ? `${t('pl.synced_at')} ${new Date(playlist.synced_at).toLocaleString()}`
      : '';
  }
}

// ── Bewertungs-Panel ──

function openPanel(track, playlist) {
  if (!track) return;
  const note = state.notes[track.id] || {};
  state.panelTrack = track;
  state.draft = { rating: note.rating || 0, comment: note.comment || '', listened: !!note.listened };
  const url = safeUrl(track.url) || safeUrl(playlist.source_url);

  $('pl-panel-content').innerHTML = `
    <div class="panel-header">
      <div class="panel-artist-name">${esc(track.title || t('pl.unknown_track'))}</div>
      <div class="panel-artist-meta">${esc(track.uploader)} ${minutes(track.duration)}</div>
    </div>
    ${url ? `<a class="btn-soundcloud" href="${esc(url)}" target="_blank" rel="noopener">${esc(t(safeUrl(track.url) ? 'pl.open_track' : 'pl.open_playlist'))}</a>` : ''}
    <div id="pl-dj"></div>
    <div class="stars-input">
      ${[1, 2, 3, 4, 5].map(n => `<button class="star-btn" data-star="${n}" aria-label="${n}">★</button>`).join('')}
    </div>
    <div class="toggle-row">
      <label class="toggle-switch"><input type="checkbox" id="pl-listened" ${state.draft.listened ? 'checked' : ''}><span class="toggle-slider"></span></label>
      <span class="toggle-label">${esc(t('panel.listened'))}</span>
    </div>
    <textarea id="pl-comment" class="comment-textarea" placeholder="${esc(t('pl.comment_placeholder'))}">${esc(state.draft.comment)}</textarea>
    <button class="btn-save" id="pl-save" ${state.readOnly ? 'disabled' : ''}>${esc(t('pl.save'))}</button>`;

  const paint = () => document.querySelectorAll('[data-star]').forEach(b =>
    b.classList.toggle('filled', Number(b.dataset.star) <= state.draft.rating));
  document.querySelectorAll('[data-star]').forEach(b => b.addEventListener('click', () => {
    const value = Number(b.dataset.star);
    state.draft.rating = state.draft.rating === value ? 0 : value;
    paint();
  }));
  paint();
  renderDjPanel(track);
  $('pl-save').addEventListener('click', saveNote);
  $('pl-panel').classList.add('open');
  $('pl-backdrop').classList.add('open');
}

function closePanel() {
  $('pl-panel').classList.remove('open');
  $('pl-backdrop').classList.remove('open');
  state.panelTrack = null;
}
$('pl-backdrop').addEventListener('click', closePanel);

function saveNote() {
  const id = state.panelTrack?.id;
  if (!id || state.readOnly) return;
  const dj_hidden = state.notes[id]?.dj_hidden;
  const note = {
    ...(dj_hidden?.length && { dj_hidden }),
    rating:   state.draft.rating,
    listened: $('pl-listened').checked,
    comment:  $('pl-comment').value.trim()
  };
  state.notes = { ...state.notes, [id]: note };
  writeCache();
  closePanel();
  render();
  // Nicht abwarten: offline löst das Promise erst nach der Synchronisation auf.
  saveTrackNote(state.uid, id, note).catch(showDbError);
}
