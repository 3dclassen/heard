// ── HEARD — Einführungstour (Artists-Seite) ──
// Startet beim ersten Login automatisch, später über Hilfe (index.html?tour=1) oder das Profil.
// Jeder Schritt hebt ein Element hervor (Spotlight) und erklärt es in einer Karte.
// Fehlt ein Element (z.B. Festival-Plakette noch nicht geladen), wird der Schritt ohne
// Hervorhebung gezeigt oder übersprungen (skipIfMissing).

import { getLang } from './i18n.js';

const DONE_KEY = 'heard_tour_done';

const TEXT = {
  de: {
    next: 'Weiter', back: 'Zurück', skip: 'Überspringen', finish: "Los geht's",
    steps: [
      { title: 'Willkommen bei HEARD',
        body: 'In einer Minute kennst Du die wichtigsten Funktionen. Du kannst die Tour jederzeit überspringen.' },
      { title: 'Suchen und filtern',
        body: 'Such nach Artists oder filtere nach Stage und Status, zum Beispiel nur Favoriten oder alles, was Du noch nicht bewertet hast. Über der Liste sortierst Du nach Name oder Sternen.' },
      { title: 'Reinhören und bewerten',
        body: 'Tippe auf einen Artist. Dort hörst Du über SoundCloud rein, vergibst 1 bis 5 Sterne, schreibst einen Kommentar und markierst, ob Du reingehört hast oder ihn sehen willst.' },
      { title: 'Dein Festival',
        body: 'Hier steht das aktive Festival. Tippe drauf, um zu wechseln oder ein neues anzulegen.' },
      { title: 'Alle Bereiche',
        body: '<ul><li><strong>Timetable:</strong> Deine 4 und 5 Sterne Artists mit Spielzeit, Überschneidungen werden markiert.</li><li><strong>Crew:</strong> Bewertungen mit Deinen Freund*innen vergleichen.</li><li><strong>Recap:</strong> Dein Rückblick nach dem Festival.</li><li><strong>Playlists:</strong> Deine SoundCloud Playlists bewerten.</li><li><strong>Hilfe:</strong> Antworten auf häufige Fragen.</li></ul>' },
      { title: 'Tag, Nacht und Sprache',
        body: 'Schalte zwischen Nacht und Tagesmodus um. Der Tagesmodus ist in der Sonne besser lesbar. Daneben wechselst Du zwischen Deutsch und Englisch.' },
      { title: 'Dein Profil',
        body: 'Über Dein Bild kommst Du ins Profil: Offline Passphrase für das Festival ohne Netz, App Update und Abmelden. Dort startest Du auch diese Tour erneut.' },
      { title: 'Viel Spaß!',
        body: 'Die Tour findest Du jederzeit wieder in der Hilfe und in Deinem Profil. Jetzt ab ins Lineup.' },
    ],
  },
  en: {
    next: 'Next', back: 'Back', skip: 'Skip', finish: "Let's go",
    steps: [
      { title: 'Welcome to HEARD',
        body: 'In one minute you will know the main features. You can skip the tour at any time.' },
      { title: 'Search and filter',
        body: 'Search for artists or filter by stage and status, for example only favorites or everything you have not rated yet. Above the list you can sort by name or stars.' },
      { title: 'Listen and rate',
        body: 'Tap an artist. There you can listen on SoundCloud, give 1 to 5 stars, write a comment and mark whether you have listened or want to see them.' },
      { title: 'Your festival',
        body: 'This shows the active festival. Tap it to switch or to create a new one.' },
      { title: 'All sections',
        body: '<ul><li><strong>Timetable:</strong> your 4 and 5 star artists with set times, conflicts are highlighted.</li><li><strong>Crew:</strong> compare ratings with your friends.</li><li><strong>Recap:</strong> your review after the festival.</li><li><strong>Playlists:</strong> rate your SoundCloud playlists.</li><li><strong>Help:</strong> answers to common questions.</li></ul>' },
      { title: 'Day, night and language',
        body: 'Switch between night and day mode. Day mode is easier to read in the sun. Next to it you switch between German and English.' },
      { title: 'Your profile',
        body: 'Tap your picture to open your profile: offline passphrase for the festival without signal, app update and logout. You can also restart this tour there.' },
      { title: 'Have fun!',
        body: 'You can find the tour again in Help and in your profile. Now go explore the lineup.' },
    ],
  },
};

// Ziele je Schritt: erstes sichtbares Element gewinnt.
const TARGETS = [
  { sel: [] },
  { sel: ['.filter-bar'] },
  { sel: ['.artist-card', '#artist-list'], scroll: true },
  { sel: ['#nav-festival'], skipIfMissing: true },
  { sel: ['#nav-menu-toggle', '.nav-links'] },
  { sel: ['#theme-toggle', '.lang-toggle'], skipIfMissing: true },
  { sel: ['#nav-avatar'] },
  { sel: [] },
];

export function isTourDone() {
  try { return localStorage.getItem(DONE_KEY) === '1'; } catch { return true; }
}

function markDone() {
  try { localStorage.setItem(DONE_KEY, '1'); } catch { /* privater Modus */ }
}

function isVisible(el) {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  const cs = getComputedStyle(el);
  return cs.display !== 'none' && cs.visibility !== 'hidden';
}

function findTarget(step) {
  for (const s of step.sel) {
    const el = document.querySelector(s);
    if (isVisible(el)) return el;
  }
  return null;
}

let active = null;

export function startTour({ onDone } = {}) {
  if (active) return;
  const txt = TEXT[getLang()] || TEXT.de;

  // Nur Schritte, deren Ziel existiert (oder die auch ohne Ziel funktionieren)
  const steps = TARGETS
    .map((tg, i) => ({ ...tg, ...txt.steps[i] }))
    .filter(s => !s.skipIfMissing || findTarget(s));

  const root = document.createElement('div');
  root.className = 'tour';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.innerHTML = `
    <div class="tour-spot" aria-hidden="true"></div>
    <div class="tour-card" aria-live="polite">
      <div class="tour-meta">
        <span class="tour-count"></span>
        <button type="button" class="tour-skip">${txt.skip}</button>
      </div>
      <div class="tour-title"></div>
      <div class="tour-body"></div>
      <div class="tour-dots" aria-hidden="true">${steps.map(() => '<span></span>').join('')}</div>
      <div class="tour-actions">
        <button type="button" class="tour-back">${txt.back}</button>
        <button type="button" class="tour-next btn-save"></button>
      </div>
    </div>`;
  document.body.appendChild(root);

  const spot  = root.querySelector('.tour-spot');
  const card  = root.querySelector('.tour-card');
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  let idx = 0;
  let target = null;

  function place() {
    const step = steps[idx];
    target = findTarget(step);
    if (!target) {
      root.classList.add('tour-no-target');
      card.classList.remove('tour-card-top');
      return;
    }
    root.classList.remove('tour-no-target');
    const r = target.getBoundingClientRect();
    const pad = 6;
    const top    = Math.max(r.top - pad, 2);
    const left   = Math.max(r.left - pad, 2);
    const width  = Math.min(r.width + pad * 2, window.innerWidth - left - 2);
    const height = Math.min(r.height + pad * 2, window.innerHeight - top - 2);
    Object.assign(spot.style, {
      top: `${top}px`, left: `${left}px`, width: `${width}px`, height: `${height}px`,
    });
    // Karte dorthin, wo das Ziel nicht ist
    const center = r.top + r.height / 2;
    card.classList.toggle('tour-card-top', center > window.innerHeight * 0.55);
  }

  function show() {
    const step = steps[idx];
    const last = idx === steps.length - 1;
    root.querySelector('.tour-count').textContent = `${idx + 1} / ${steps.length}`;
    root.querySelector('.tour-title').textContent = step.title;
    root.querySelector('.tour-body').innerHTML = step.body;
    root.querySelector('.tour-back').style.visibility = idx === 0 ? 'hidden' : '';
    root.querySelector('.tour-next').textContent = last ? txt.finish : txt.next;
    root.querySelector('.tour-skip').style.visibility = last ? 'hidden' : '';
    root.querySelectorAll('.tour-dots span').forEach((d, i) => d.classList.toggle('on', i === idx));

    const tgt = findTarget(step);
    if (step.scroll && tgt) {
      const r = tgt.getBoundingClientRect();
      if (r.top < 80 || r.bottom > window.innerHeight * 0.5) {
        window.scrollTo({ top: window.scrollY + r.top - 140, behavior: 'instant' });
      }
    }
    place();
  }

  function end() {
    markDone();
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, true);
    document.removeEventListener('keydown', onKey);
    root.remove();
    document.body.style.overflow = prevOverflow;
    active = null;
    onDone?.();
  }

  function onKey(e) {
    if (e.key === 'Escape') end();
    else if (e.key === 'ArrowRight') next();
    else if (e.key === 'ArrowLeft' && idx > 0) { idx--; show(); }
  }

  function next() {
    if (idx >= steps.length - 1) { end(); return; }
    idx++; show();
  }

  root.querySelector('.tour-next').addEventListener('click', next);
  root.querySelector('.tour-back').addEventListener('click', () => { if (idx > 0) { idx--; show(); } });
  root.querySelector('.tour-skip').addEventListener('click', end);
  window.addEventListener('resize', place);
  window.addEventListener('scroll', place, true);
  document.addEventListener('keydown', onKey);

  active = { end };
  show();
}
