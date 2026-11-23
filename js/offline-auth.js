// ── HEARD — Offline-Auth (Passphrase) ──

import { ensureUserProfile } from './firebase.js';
import { isOnline } from './sync.js';

const LS_HASH      = 'heard_offline_hash';
const LS_USER      = 'heard_user_cache';
const LS_DISMISSED = 'heard_passphrase_prompt_dismissed';

// ── Speicher-Härtung (iOS) ──
// iOS räumt localStorage von Web-Apps nach Inaktivität weg, IndexedDB hält meist länger.
// Deshalb spiegeln wir die offline-kritischen Werte zusätzlich in IndexedDB und holen sie
// beim Start zurück, falls localStorage leer ist. Zusätzlich bitten wir den Browser um
// dauerhaften Speicher (storage.persist) — iOS gewährt das für installierte Home-Screen-Apps.
const MIRRORED = [LS_HASH, LS_USER, LS_DISMISSED];

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('heard-offline', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, value) {
  try {
    const db = await idbOpen();
    await new Promise((res, rej) => {
      const tx = db.transaction('kv', 'readwrite');
      if (value == null) tx.objectStore('kv').delete(key); else tx.objectStore('kv').put(value, key);
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
    db.close();
  } catch { /* IndexedDB nicht verfügbar — localStorage bleibt */ }
}

async function idbGet(key) {
  try {
    const db = await idbOpen();
    const value = await new Promise((res, rej) => {
      const req = db.transaction('kv').objectStore('kv').get(key);
      req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error);
    });
    db.close();
    return value;
  } catch { return undefined; }
}

function setItem(key, value) {
  localStorage.setItem(key, value);
  idbSet(key, value);
}

// Holt fehlende Werte aus IndexedDB zurück nach localStorage und fragt persistenten Speicher an.
// Wird beim Laden des Moduls abgewartet, damit hasOfflineHash()/hasCachedUser() sofort stimmen.
export async function restoreOfflineStorage() {
  try {
    for (const key of MIRRORED) {
      if (localStorage.getItem(key) == null) {
        const value = await idbGet(key);
        if (value != null) localStorage.setItem(key, value);
      } else {
        idbSet(key, localStorage.getItem(key)); // Spiegel auffrischen
      }
    }
    if (navigator.storage?.persist) navigator.storage.persist();
  } catch (err) {
    console.warn('[offline-auth] restoreOfflineStorage fehlgeschlagen:', err);
  }
}
await restoreOfflineStorage();

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function setupPassphrase(passphrase) {
  const hash = await sha256(passphrase.trim());
  setItem(LS_HASH, hash);
  return hash;
}

export async function verifyPassphrase(passphrase) {
  const stored = localStorage.getItem(LS_HASH);
  if (!stored) return false;
  const hash = await sha256(passphrase.trim());
  return hash === stored;
}

export function hasOfflineHash() {
  return !!localStorage.getItem(LS_HASH);
}

// Bereits in Firebase gespeicherten Hash lokal übernehmen (z.B. nach Storage-Verlust
// oder auf einem neuen Gerät) — verhindert, dass erneut eine neue Passphrase
// vorgeschlagen wird, obwohl der User schon eine eingerichtet hat.
export function importOfflineHash(hash) {
  if (!hash) return;
  setItem(LS_HASH, hash);
}

// Merkt sich, dass der User den Setup-Vorschlag bewusst weggeklickt hat, damit er
// nicht bei jedem Login erneut mit einer neuen Vorschlags-Passphrase auftaucht.
// Über "Profil → Passphrase einrichten" bleibt das Setup jederzeit manuell erreichbar.
export function hasDismissedPassphrasePrompt() {
  return !!localStorage.getItem(LS_DISMISSED);
}

export function dismissPassphrasePrompt() {
  setItem(LS_DISMISSED, '1');
}

// Bereits in Firebase hinterlegten Dismissed-Status lokal übernehmen (z.B. nach
// Storage-Verlust oder auf einem neuen Gerät) — analog zu importOfflineHash().
export function importDismissed(flag) {
  if (flag) setItem(LS_DISMISSED, '1');
}

export function hasCachedUser() {
  return !!localStorage.getItem(LS_USER);
}

export function getCachedUser() {
  try { return JSON.parse(localStorage.getItem(LS_USER) || 'null'); }
  catch { return null; }
}

export function cacheUserForOffline(user) {
  setItem(LS_USER, JSON.stringify({
    uid:         user.uid,
    displayName: user.displayName || '',
    email:       user.email       || '',
    photoURL:    user.photoURL    || ''
  }));
}

// Wie ensureUserProfile(), aber offline-sicher: macht KEINEN Firestore-Roundtrip wenn
// wir offline sind (der würde ohne warmen IndexedDB-Cache für dieses users/{uid}-Doc
// hängen/failen und, weil er ungeprüft awaited wird, den kompletten Login-Flow blockieren
// — das war der eigentliche Bug hinter "App geht offline nicht", unabhängig von der
// Passphrase). Gibt offline einfach null zurück; der restliche Code liest state.userProfile
// überall defensiv mit ?. aus, das trägt also problemlos.
export async function ensureUserProfileOffline(user) {
  if (!isOnline()) return null;
  try {
    // navigator.onLine ist bei "WLAN ohne Internet" (Festivalgelände!) true — der Firestore-
    // Aufruf würde dann lange hängen. Deshalb mit Timeout; danach ohne Profil weiter.
    return await Promise.race([
      ensureUserProfile(user),
      new Promise(resolve => setTimeout(() => resolve(null), 5000))
    ]);
  } catch (err) {
    console.warn('[offline-auth] ensureUserProfile fehlgeschlagen, fahre ohne Profil fort:', err);
    return null;
  }
}

export function generatePassphraseSuggestion(userName, artists, ratings, userId) {
  const firstName = (userName || 'Du').split(' ')[0];
  const favorites = ratings
    .filter(r => r.user_id === userId && r.want_to_see)
    .map(r => artists.find(a => a.id === r.artist_id)?.name)
    .filter(Boolean);

  if (favorites.length >= 1) {
    const pick = favorites[Math.floor(Math.random() * favorites.length)];
    const opts = [
      `${firstName} will ${pick} unbedingt live sehen`,
      `${pick} auf dem Swamp um 4 Uhr morgens`,
      `${firstName} und ${pick} — das wird legendär`,
    ];
    return opts[Math.floor(Math.random() * opts.length)];
  }

  const fallback = [
    `${firstName} tanzt bis der Arzt kommt`,
    `Das Line-Up dieses Jahr ist der Hammer`,
    `${firstName} kommt entspannt vom Festival zurück`,
  ];
  return fallback[Math.floor(Math.random() * fallback.length)];
}
