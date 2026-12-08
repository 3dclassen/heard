#!/usr/bin/env node
// ── HEARD Scraper — MODEM (beliebiges Jahr) ──
//
// Scrapt Artists + SoundCloud-Links von den drei MODEM-Stage-Seiten und importiert sie
// in Firebase Firestore. Läuft beliebig oft: bereits vorhandene Artists (gleicher Name im
// selben Festival) werden NICHT doppelt angelegt und nie verändert — Ratings bleiben also
// immer erhalten. Neue Artists werden ergänzt, fehlende SoundCloud-Links nachgetragen.
//
// Jahres-Schutz: Eine Stage-Seite wird nur importiert, wenn im Text "Festival <JAHR> |"
// steht (z.B. "Mo:Dem Festival 2027 | 2 – 8 August") oder das Jahres-Logo eingebunden ist
// (z.B. ".../Modem27_logo.svg", so bei der HIVE Seite 2027). Solange MODEM eine Stage noch nicht
// aktualisiert hat, zeigt die Seite das alte Line-up — das würde sonst fälschlich als
// neues Jahr importiert.
//
// Aufruf (im Ordner scraper/):
//   node scrape-modem.js                     # Dry-Run für 2027 (Standard, schreibt nichts)
//   node scrape-modem.js --write             # importiert in Firestore
//   node scrape-modem.js --year=2027 --stages=swamp,hive
//   node scrape-modem.js --write --yes       # ohne Rückfrage
//
// Voraussetzung: scraper/service-account.json (gitignored) + npm install

import axios   from 'axios';
import * as cheerio from 'cheerio';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { createRequire } from 'module';
import { createInterface } from 'readline';

const args  = process.argv.slice(2);
const opt   = (name, fallback) => (args.find(a => a.startsWith(`--${name}=`)) || '').split('=')[1] || fallback;
const WRITE = args.includes('--write');
const YES   = args.includes('--yes');

// ── Konfiguration ──

const YEAR        = Number(opt('year', '2027'));
const FESTIVAL_ID = `modem-${YEAR}`;
const ALL_STAGES  = [
  { id: 'hive',  url: 'https://modemfestival.com/the-hive/'  },
  { id: 'swamp', url: 'https://modemfestival.com/the-swamp/' },
  { id: 'seed',  url: 'https://modemfestival.com/the-seed/'  }
];
const STAGE_FILTER = opt('stages', '');
const STAGES = STAGE_FILTER
  ? ALL_STAGES.filter(s => STAGE_FILTER.split(',').includes(s.id))
  : ALL_STAGES;

// Festival-Zeitraum (nur für das Festival-Dokument)
const FESTIVAL_DATES = {
  2027: { date_start: '2027-08-02', date_end: '2027-08-08' }
};

const norm = s => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// ── Scraping ──

async function scrapeStage(stage) {
  console.log(`[scraper] Lade ${stage.url} ...`);
  const { data: html } = await axios.get(stage.url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; HEARD-Scraper/1.0)' },
    timeout: 20000
  });

  // Jahres-Schutz
  const yy = String(YEAR).slice(-2);
  if (!new RegExp(`Festival\\s+${YEAR}\\s*\\||Modem${yy}_logo`, 'i').test(html)) {
    console.warn(`[scraper] ${stage.id}: Seite zeigt noch NICHT das ${YEAR}-Line-up — übersprungen.`);
    return { artists: [], skipped: true };
  }

  const $ = cheerio.load(html);
  const artists = [];
  const seen = new Set();

  // Artists sind Elementor-Buttons: <a class="elementor-button" href="soundcloud…"><span class="elementor-button-text">NAME</span></a>
  // Buttons ohne SoundCloud-Link (z.B. Tickets) werden nur übernommen, wenn sie gar keinen
  // Link haben — dann ist es ein Artist ohne SoundCloud.
  $('a.elementor-button').each((_, el) => {
    const name = $(el).find('.elementor-button-text').text()
      .replace(/[\u200B-\u200F\u2060\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
    const href = ($(el).attr('href') || '').trim();
    if (!name) return;
    if (/\bTBA\b|surprise act/i.test(name)) return; // Platzhalter, kein Artist

    const isSoundcloud = /soundcloud\.com\/[^/\s]+/i.test(href);
    if (href && href !== '#' && !isSoundcloud) return; // Ticket-/Shop-Buttons etc.
    if (isSoundcloud && /soundcloud\.com\/mo_dem/i.test(href)) return; // Festival-eigener Account

    const key = norm(name);
    if (!key || seen.has(key)) return;
    seen.add(key);

    artists.push({
      name,
      stage:          stage.id,
      soundcloud_url: isSoundcloud ? href : null,
      festival_id:    FESTIVAL_ID
    });
  });

  // Ein SoundCloud-Link, der bei mehreren Namen steht, ist ein Fehler auf der Seite
  // (2027: ΞXYZΞD zeigt auf TROMO). Dann bleibt er nur beim passenden Namen.
  const byUrl = new Map();
  artists.forEach(a => a.soundcloud_url && byUrl.set(a.soundcloud_url, [...(byUrl.get(a.soundcloud_url) || []), a]));
  for (const [url, list] of byUrl) {
    if (list.length < 2) continue;
    const slug = norm(url.split('/').pop());
    list.forEach(a => { if (norm(a.name).replace(/ /g, '') !== slug.replace(/ /g, '')) a.soundcloud_url = null; });
  }

  console.log(`[scraper] ${stage.id}: ${artists.length} Artists gefunden (${artists.filter(a => !a.soundcloud_url).length} ohne SoundCloud)`);
  return { artists, skipped: false };
}

// ── Firebase ──

function initFirestore() {
  const path = './service-account.json';
  if (!existsSync(path)) {
    console.error(`[scraper] FEHLER: ${path} nicht gefunden (Firebase Console → Dienstkonten → neuer Schlüssel). Niemals committen!`);
    process.exit(1);
  }
  const require = createRequire(import.meta.url);
  const admin = require('firebase-admin');
  if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(readFileSync(path, 'utf8'))) });
  return { admin, db: admin.firestore() };
}

function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(res => rl.question(question, a => { rl.close(); res(a.trim().toLowerCase()); }));
}

// ── Hauptprogramm ──

async function main() {
  console.log('='.repeat(56));
  console.log(`HEARD Scraper — MODEM ${YEAR}  (${FESTIVAL_ID})`);
  console.log(WRITE ? '(SCHREIBEN in Firestore)' : '(DRY RUN — es wird nichts geschrieben)');
  console.log('='.repeat(56));

  const scraped = [];
  const doneStages = [];
  for (const stage of STAGES) {
    try {
      const { artists, skipped } = await scrapeStage(stage);
      if (!skipped) { scraped.push(...artists); doneStages.push(stage.id); }
    } catch (err) {
      console.error(`[scraper] Fehler bei ${stage.id}:`, err.message);
    }
    await new Promise(r => setTimeout(r, 1500));
  }

  writeFileSync('./modem-artists.json', JSON.stringify(scraped, null, 2));
  console.log(`\n[scraper] ${scraped.length} Artists aus Stages [${doneStages.join(', ') || '—'}] → modem-artists.json`);

  if (scraped.length === 0) { console.log('[scraper] Nichts zu tun.'); return; }

  // Bestand lesen (nur lesend) und vergleichen
  const { admin, db } = initFirestore();
  const existingSnap = await db.collection('artists').where('festival_id', '==', FESTIVAL_ID).get();
  // Duplikat = gleicher Name im Festival, egal auf welcher Stage
  const existing = new Map(existingSnap.docs.map(d => [norm(d.data().name), d]));

  const toCreate = [];
  const newKeys  = new Set();
  const toPatch  = [];   // vorhandene Artists, denen nur der SoundCloud-Link fehlt
  for (const a of scraped) {
    const key = norm(a.name);
    const doc = existing.get(key);
    if (!doc) { if (!newKeys.has(key)) { newKeys.add(key); toCreate.push(a); } }
    else if (a.soundcloud_url && !doc.data().soundcloud_url) toPatch.push({ id: doc.id, url: a.soundcloud_url, name: a.name });
  }

  console.log(`\nIn Firestore schon vorhanden: ${existingSnap.size}`);
  console.log(`Neu anzulegen:                ${toCreate.length}`);
  console.log(`SoundCloud-Link nachtragen:   ${toPatch.length}`);
  toCreate.slice(0, 8).forEach(a => console.log(`   + [${a.stage}] ${a.name}  ${a.soundcloud_url || '(kein Link)'}`));
  if (toCreate.length > 8) console.log(`   … und ${toCreate.length - 8} weitere`);

  if (!WRITE) {
    console.log('\nDRY RUN beendet. Zum Schreiben: node scrape-modem.js --write');
    return;
  }

  if (!YES && (await ask(`\n${FESTIVAL_ID} anlegen/aktualisieren und ${toCreate.length} Artists schreiben? (ja/nein) `)) !== 'ja') {
    console.log('Abgebrochen.'); return;
  }

  // Backup der aktuellen Artists dieses Festivals
  mkdirSync('./backups', { recursive: true });
  const backupFile = `./backups/artists-${FESTIVAL_ID}-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(backupFile, JSON.stringify(existingSnap.docs.map(d => ({ id: d.id, ...d.data() })), null, 2));

  // Festival-Dokument: Stages werden zusammengeführt, nichts wird überschrieben
  const festRef  = db.collection('festivals').doc(FESTIVAL_ID);
  const festSnap = await festRef.get();
  const oldStages = festSnap.exists ? (festSnap.data().stages || []) : [];
  await festRef.set({
    name:     `MODEM ${YEAR}`,
    location: 'Kroatien',
    stages:   [...new Set(['hive', 'swamp', 'seed', ...oldStages])],
    ...(FESTIVAL_DATES[YEAR] || {}),
    ...(festSnap.exists ? {} : { created_at: admin.firestore.FieldValue.serverTimestamp() })
  }, { merge: true });
  console.log(`[scraper] Festival-Dokument festivals/${FESTIVAL_ID} ${festSnap.exists ? 'aktualisiert' : 'angelegt'}`);

  const ops = [
    ...toCreate.map(a => ({ type: 'create', a })),
    ...toPatch.map(p => ({ type: 'patch', p }))
  ];
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    ops.slice(i, i + 400).forEach(op => {
      if (op.type === 'create') {
        batch.set(db.collection('artists').doc(), { ...op.a, created_at: admin.firestore.FieldValue.serverTimestamp() });
      } else {
        batch.update(db.collection('artists').doc(op.p.id), { soundcloud_url: op.p.url });
      }
    });
    await batch.commit();
  }
  console.log(`[scraper] Fertig: ${toCreate.length} angelegt, ${toPatch.length} Links ergänzt. Backup: ${backupFile}`);
}

main().catch(err => { console.error('[scraper] Kritischer Fehler:', err); process.exit(1); });
