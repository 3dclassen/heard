importScripts('./version.js');
const CACHE_NAME = 'heard-v' + self.APP_VERSION;

// Statische App-Dateien die gecacht werden
const STATIC_ASSETS = [
  './',
  './index.html',
  './timetable.html',
  './crew.html',
  './recap.html',
  './playlists.html',
  './admin.html',
  './help.html',
  './css/design-tokens.css',
  './css/style.css',
  './version.js',
  './js/firebase.js',
  './js/app.js',
  './js/sw-register.js',
  './js/nav-menu.js',
  './js/i18n.js',
  './js/help.js',
  './js/offline-auth.js',
  './js/rating.js',
  './js/timetable.js',
  './js/sync.js',
  './js/admin.js',
  './js/crew.js',
  './js/recap.js',
  './js/playlists.js',
  './js/soundcloud.js',
  './js/dj-match.js',
  './js/lineups.js',
  './js/theme.js',
  './js/nav-festival.js',
  './js/tour.js',
  './fonts/fonts.css',
  './fonts/unbounded-var-latin.woff2',
  './fonts/unbounded-var-latin-ext.woff2',
  './fonts/atkinson-400-latin.woff2',
  './fonts/atkinson-400-latin-ext.woff2',
  './fonts/atkinson-400i-latin.woff2',
  './fonts/atkinson-400i-latin-ext.woff2',
  './fonts/atkinson-700-latin.woff2',
  './fonts/atkinson-700-latin-ext.woff2',
  './manifest.json',
  // Firebase-SDK liegt lokal (vendor/) statt auf gstatic.com — sonst startet die App
  // offline nicht, sobald der Browser (v.a. iOS) den HTTP-Cache geleert hat.
  './vendor/firebase/firebase-app.js',
  './vendor/firebase/firebase-auth.js',
  './vendor/firebase/firebase-firestore.js',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

// Install: statische Assets vorab cachen
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(STATIC_ASSETS.map(url => new Request(url, { cache: 'reload' })));
    }).then(() => self.skipWaiting())
  );
});

// Activate: alte HEARD-Caches löschen (andere Apps auf 3dclassen.github.io teilen sich
// denselben Cache-Speicher, deren Einträge bleiben stehen), dann alle Clients über Update informieren
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('heard-') && k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(() => self.clients.matchAll({ includeUncontrolled: true }))
      .then(clients => clients.forEach(c => c.postMessage({ type: 'SW_UPDATED', version: CACHE_NAME })))
  );
});

// Fetch: Cache first für statische Assets, Network first für Firebase
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  // Firebase und Google Auth: immer Network (kein Cache)
  if (
    url.hostname.includes('firestore.googleapis.com') ||
    url.hostname.includes('firebase') ||
    url.hostname.includes('googleapis.com') ||
    url.hostname.includes('gstatic.com') ||
    // SoundCloud (oEmbed + Player) nie cachen
    url.hostname.includes('soundcloud.com') || url.hostname.includes('sndcdn.com')
  ) {
    return; // Browser-Standard verwenden
  }

  // version.js ist die einzige Update-Signalquelle: sie treibt sowohl den Cache-Busting-
  // Query-Param bei der SW-Registrierung (sw-register.js) als auch APP_VERSION hier selbst.
  // Würde sie wie alle anderen Assets Cache-first bedient, würde ein alter Service Worker
  // sich damit selbst am Leben erhalten — die Seite läse für immer die alte Versionsnummer,
  // registriert daher immer wieder dieselbe sw.js-URL, und nie wird ein Update erkannt (das
  // war der Grund für "Update kommt nicht an, egal ob aus-/eingeloggt"). Deshalb hier immer
  // zuerst frisch vom Netz holen, HTTP-Cache explizit umgehen, nur offline auf Cache zurückfallen.
  if (url.pathname.endsWith('/version.js')) {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' })
        .then(response => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
          return response;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // Statische Assets: Cache first, dann Network.
  // ignoreSearch: Seiten/Skripte mit Query-String (z.B. ?v=0.30, ?foo) treffen trotzdem den
  // Cache-Eintrag — sonst läuft die Anfrage offline ins Leere.
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(response => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => {
        // Offline-Fallback für Navigation: erst die passende Seite, dann index.html
        if (event.request.mode === 'navigate') {
          return caches.match(url.pathname, { ignoreSearch: true })
            .then(page => page || caches.match('./index.html'));
        }
        return Response.error();
      });
    })
  );
});

// Sync-Event: Pending Ratings nach Firebase hochladen (wenn wieder online)
self.addEventListener('sync', event => {
  if (event.tag === 'sync-ratings') {
    event.waitUntil(syncPendingRatings());
  }
});

async function syncPendingRatings() {
  // Die eigentliche Sync-Logik läuft in sync.js im App-Kontext
  // Hier nur ein Signal senden dass Sync gestartet werden soll
  const clients = await self.clients.matchAll();
  clients.forEach(client => client.postMessage({ type: 'SYNC_REQUESTED' }));
}
