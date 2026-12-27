#!/usr/bin/env node
/**
 * gen1_covers.mjs: put the Gen 1 card art live.
 *
 * The app shows a Gen 1 cover once its day is in src/data/gen1_covers.json; until then the card
 * borrows its Gen 0 cover. So upload first, then let `map` add only what it finds live.
 *
 *   prepare --src <art folder> --out <folder>   Make poster/day-001.jpg, painted/..., lb/... from the approved picks.
 *                                               Originals are only read.
 *   upload  --out <folder> [--yes]              Upload to gen1_covers/. Dry run unless --yes.
 *   map     [--write]                           Check every day on the public URL and list the live ones.
 *
 * Picks come from <src>/_gen1_picks/gen1_picks.csv (posters), gen1_picks_painted.csv and gen1_picks_lb.csv.
 * Rows with `hold` in the status column, and days listed in gen1_cover_holds.json, are skipped.
 * Story covers go by the Gen 1 number instead of the song's day: put story/day-004.jpg (or day-001b.jpg for a
 * Friday song from the 365) in the --out folder by hand, then upload and map.
 * Upload needs the same env vars as bombshell_covers.mjs: R2_ACCOUNT_ID (or R2_ENDPOINT),
 * R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAP = path.join(ROOT, 'src/data/gen1_covers.json');
const BASE = (process.env.STORAGE_BASE_URL || 'https://files.th3scr1b3.art/').replace(/\/?$/, '/');
const ARTS = { poster: 'gen1_picks.csv', painted: 'gen1_picks_painted.csv', lb: 'gen1_picks_lb.csv' };
/** Days to leave out for now, per art. */
const HOLDS = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/gen1_cover_holds.json'), 'utf8'));
const isHeld = (art, day) => (HOLDS[art] || []).includes(Number(day));
const FILE_RE = /^day-(\d{3})b?\.jpg$/;
const LIVE_ARTS = [...Object.keys(ARTS), 'story'];
const WEEKS = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/gen1_episodes.json'), 'utf8'));
/** Story file for a song's day, by its place in the Gen 1 year. Same rule as gen1Number in src/lib/gen1.ts. */
const storyFileFor = (day) => {
  const at = WEEKS.flatMap((w) => [w.friday, ...w.weekend, ...w.story]).indexOf(day);
  return `day-${String(at + 1).padStart(3, '0')}${at % 7 === 0 && WEEKS[at / 7].newSong ? 'b' : ''}.jpg`;
};
const fileFor = (day) => `day-${String(day).padStart(3, '0')}.jpg`;

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name) => {
  const i = rest.indexOf(`--${name}`);
  if (i < 0) return undefined;
  return rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[i + 1] : true;
};
const need = (name) => {
  const v = flag(name);
  if (typeof v !== 'string') { console.error(`Missing --${name} <folder>`); process.exit(1); }
  return v;
};

/** Small CSV reader: quoted fields may hold commas and doubled quotes. */
export function parseCsv(text) {
  const rows = [[]]; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); }
    else cell += c;
  }
  if (cell || rows.at(-1).length) rows.at(-1).push(cell.replace(/\r$/, ''));
  const [head, ...body] = rows.filter((r) => r.length > 1);
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

async function prepare() {
  const src = need('src'); const out = need('out');
  const { default: sharp } = await import('sharp');
  for (const [art, csv] of Object.entries(ARTS)) {
    const list = path.join(src, '_gen1_picks', csv);
    if (!fs.existsSync(list)) { console.log(`${art}: no ${csv} yet, skipped.`); continue; }
    fs.mkdirSync(path.join(out, art), { recursive: true });
    let made = 0; const held = [];
    for (const p of parseCsv(fs.readFileSync(list, 'utf8'))) {
      if (p.status === 'hold' || isHeld(art, p.day)) { held.push(p.day); continue; }
      const size = art === 'lb' ? [1600, 900] : [1024, 1024];
      await sharp(path.join(src, p.file)).resize(...size, { fit: 'cover' }).jpeg({ quality: 86, mozjpeg: true }).toFile(path.join(out, art, fileFor(p.day)));
      made++;
    }
    console.log(`${art}: made ${made} covers.${held.length ? ` Held back: day ${held.join(', ')}.` : ''}`);
  }
}

async function upload() {
  const out = need('out');
  const files = LIVE_ARTS.flatMap((art) => (fs.existsSync(path.join(out, art))
    ? fs.readdirSync(path.join(out, art)).filter((f) => FILE_RE.test(f) && !isHeld(art, f.slice(4, 7))).sort().map((f) => `${art}/${f}`) : []));
  if (!flag('yes')) { console.log(`Dry run: would upload ${files.length} covers to gen1_covers/. Add --yes to do it.`); return; }
  const { R2_ACCOUNT_ID, R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = process.env;
  if (!(R2_ACCOUNT_ID || R2_ENDPOINT) || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET) {
    console.error('Set R2_ACCOUNT_ID (or R2_ENDPOINT), R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET.'); process.exit(1);
  }
  const { S3Client, PutObjectCommand } = await import('@aws-sdk/client-s3');
  const s3 = new S3Client({
    region: 'auto', endpoint: R2_ENDPOINT || `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
  });
  for (const f of files) {
    await s3.send(new PutObjectCommand({
      Bucket: R2_BUCKET, Key: `gen1_covers/${f}`, Body: fs.readFileSync(path.join(out, f)),
      ContentType: 'image/jpeg', CacheControl: 'public, max-age=86400',
    }));
  }
  console.log(`Uploaded ${files.length} covers.`);
}

async function map() {
  const live = {};
  const days = Array.from({ length: 365 }, (_, i) => i + 1);
  for (let i = 0; i < days.length; i += 20) {
    await Promise.all(days.slice(i, i + 20).map(async (d) => {
      const arts = [];
      for (const art of LIVE_ARTS) {
        const res = await fetch(`${BASE}gen1_covers/${art}/${art === 'story' ? storyFileFor(d) : fileFor(d)}`, { method: 'HEAD' });
        if (res.ok && /^image\//.test(res.headers.get('content-type') || '')) arts.push(art);
        else if (!res.ok && res.status !== 404) throw new Error(`Day ${d}: ${res.status} from storage. Nothing written.`);
      }
      if (arts.length) live[d] = arts;
    }));
  }
  const missing = days.filter((d) => !live[d]);
  for (const art of LIVE_ARTS) console.log(`${art}: ${Object.values(live).filter((a) => a.includes(art)).length} live`);
  console.log(`${365 - missing.length} of 365 days have art.${missing.length && missing.length < 60 ? ` Missing: day ${missing.join(', ')}.` : ''}`);
  if (flag('write')) { fs.writeFileSync(MAP, `${JSON.stringify(live, null, 2)}\n`); console.log('Updated src/data/gen1_covers.json'); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const run = { prepare, upload, map }[cmd];
  if (!run) { console.log('Commands: prepare, upload, map. See the top of this file.'); process.exit(cmd ? 1 : 0); }
  await run();
}
