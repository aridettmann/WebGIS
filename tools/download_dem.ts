// Downloads ground elevations for terrain screening (owner-approved, 21 Nov 2026): Geoscience Australia's 1-second
// DEM-H (SRTM-derived, hydrologically enforced) for Victoria plus 5 km, as GeoTIFF tiles from GA's public WCS.
// Optional second source behind a flag: Copernicus GLO-30 from the AWS open-data bucket (no account).
//
//   node tools/download_dem.ts --probe                    # ONE small request; prints what came back; saves nothing else
//   node tools/download_dem.ts --dry-run                  # the tiles, URLs and expected size; no requests
//   node tools/download_dem.ts                            # download (resumable; run again to continue)
//   node tools/download_dem.ts --source copernicus [--probe | --dry-run]
//   options: --out <folder> (default web-gis-data/downloads/dem-h-1s or copernicus-glo30), --limit <n> tiles,
//            --coverage <WCS coverage name> (DEM-H; default 1)
//
// Rules kept (coordinator's brief): a generic client name; only the layer name and bounding boxes are sent;
// certificates are verified (Node's fetch; this laptop's Node uses the Windows certificate store); one request a
// second; stops on 401 / 403 / 429, a CAPTCHA, an HTML page or an XML error instead of data; never overwrites a
// file (".part" then rename; an existing tile is kept and only recorded); every tile checksummed (SHA-256) in
// download.json. Then: python tools/build_terrain.py. Preliminary prospecting information only.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CLIENT = 'web-gis-prospecting/1.0';
/** Victoria's box (lon/lat), as the wind maps cover it. */
export const VICTORIA: Box = [140.96, -39.2, 149.98, -33.98];
export const MARGIN_KM = 5;
export type Box = [number, number, number, number];

export interface Source {
  key: 'dem-h' | 'copernicus';
  name: string;
  publisher: string;
  folder: string;
  host: string;
  /** Tile size, degrees. */
  tileDeg: number;
  dataDate: string;
  licence: string;
}

export const SOURCES: Record<Source['key'], Source> = {
  'dem-h': {
    key: 'dem-h',
    name: 'DEM-H: 1 second SRTM Digital Elevation Model, hydrologically enforced',
    publisher: 'Geoscience Australia',
    folder: 'dem-h-1s',
    host: 'services.ga.gov.au',
    tileDeg: 0.5,
    dataDate: '2000 (SRTM radar capture, February 2000; DEM-H released 2011)',
    licence: 'CC BY 4.0',
  },
  copernicus: {
    key: 'copernicus',
    name: 'Copernicus DEM GLO-30 (30 m)',
    publisher: 'European Space Agency / Copernicus, via the AWS open data registry',
    folder: 'copernicus-glo30',
    host: 'copernicus-dem-30m.s3.amazonaws.com',
    tileDeg: 1,
    dataDate: '2011-2015 (TanDEM-X radar capture)',
    licence: 'Copernicus DEM licence (free use with attribution)',
  },
};

export const GA_WCS = 'https://services.ga.gov.au/gis/services/DEM_SRTM_1Second_Hydro_Enforced_2024/MapServer/WCSServer';
/** Cells per tile side for DEM-H: 0.5° at 1 second. */
export const DEMH_PX = 1800;

const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;

/** Victoria's box grown by `km` (latitude degrees ~111 km; longitude at the box's southern edge). */
export function withMargin(b: Box, km = MARGIN_KM): Box {
  const dLat = km / 111.32;
  const dLon = km / (111.32 * Math.cos((Math.abs(b[1]) * Math.PI) / 180));
  return [r6(b[0] - dLon), r6(b[1] - dLat), r6(b[2] + dLon), r6(b[3] + dLat)];
}

export interface Tile {
  name: string;
  box: Box;
}

/** Tiles of `deg` degrees on the whole-degree grid that cover a box, west to east then south to north. */
export function tilesFor(b: Box, deg: number, prefix: string): Tile[] {
  const out: Tile[] = [];
  const x0 = Math.floor(b[0] / deg) * deg;
  const y0 = Math.floor(b[1] / deg) * deg;
  for (let y = y0; y < b[3] - 1e-9; y = r6(y + deg)) {
    for (let x = x0; x < b[2] - 1e-9; x = r6(x + deg)) {
      const name = `${prefix}_${y < 0 ? 'S' : 'N'}${Math.abs(y).toFixed(2).replace('.', 'p')}_E${x.toFixed(2).replace('.', 'p')}`;
      out.push({ name, box: [r6(x), r6(y), r6(x + deg), r6(y + deg)] });
    }
  }
  return out;
}

/** WCS 1.0.0 GetCoverage for one tile: only the layer (coverage) name and the box are sent. */
export function wcsUrl(base: string, coverage: string, box: Box, px: number): string {
  const q = new URLSearchParams({
    SERVICE: 'WCS',
    VERSION: '1.0.0',
    REQUEST: 'GetCoverage',
    COVERAGE: coverage,
    CRS: 'EPSG:4326',
    BBOX: box.join(','),
    WIDTH: String(px),
    HEIGHT: String(px),
    FORMAT: 'GeoTIFF',
  });
  return `${base}?${q.toString()}`;
}

export const capabilitiesUrl = (base: string): string => `${base}?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCapabilities`;

/** Copernicus GLO-30 1° tile whose south-west corner is (lon, lat) (the tile names give that corner). */
export function copernicusUrl(lon: number, lat: number): string {
  const ns = `${lat < 0 ? 'S' : 'N'}${String(Math.abs(lat)).padStart(2, '0')}_00`;
  const ew = `${lon < 0 ? 'W' : 'E'}${String(Math.abs(lon)).padStart(3, '0')}_00`;
  const n = `Copernicus_DSM_COG_10_${ns}_${ew}_DEM`;
  return `https://${SOURCES.copernicus.host}/${n}/${n}.tif`;
}

// Copernicus tile names give the latitude and longitude of the tile's lower-left corner, like SRTM's (S38_00_E144_00
// covers 38°S to 37°S, 144°E to 145°E). The build step reads each file's true bounds with GDAL, so a naming slip
// would only leave a gap, which build_terrain.py reports.
export function copernicusTiles(b: Box): (Tile & { url: string })[] {
  return tilesFor(b, 1, 'cop30').map((t) => ({ ...t, url: copernicusUrl(t.box[0], t.box[1]) }));
}

export type Verdict = { ok: true } | { ok: false; stop: boolean; reason: string };

/** Whether an answer is a GeoTIFF; anything else stops the run (or, for a missing sea tile, skips it). */
export function judge(status: number, contentType: string | null, head: Uint8Array): Verdict {
  const text = new TextDecoder('latin1').decode(head.slice(0, 600)).toLowerCase();
  if (status === 401 || status === 403) return { ok: false, stop: true, reason: `refused (${status}): the service does not allow this; stopping` };
  if (status === 429) return { ok: false, stop: true, reason: 'too many requests (429); stopping' };
  if (status === 404) return { ok: false, stop: false, reason: 'no tile here (404)' };
  if (status !== 200) return { ok: false, stop: status < 500, reason: `HTTP ${status}` };
  if (/captcha|are you a robot|access denied/.test(text)) return { ok: false, stop: true, reason: 'a CAPTCHA or access page came back; stopping' };
  const tiff = head.length >= 4 && ((head[0] === 0x49 && head[1] === 0x49 && head[2] === 0x2a && head[3] === 0x00) || (head[0] === 0x4d && head[1] === 0x4d && head[2] === 0x00 && head[3] === 0x2a) || (head[0] === 0x49 && head[1] === 0x49 && head[2] === 0x2b));
  if (tiff) return { ok: true };
  if ((contentType ?? '').includes('html') || text.includes('<html')) return { ok: false, stop: true, reason: 'an HTML page came back instead of data; stopping' };
  if (text.includes('serviceexception') || text.includes('<?xml')) return { ok: false, stop: true, reason: `the service answered with an error: ${text.replace(/\s+/g, ' ').slice(0, 300)}` };
  return { ok: false, stop: true, reason: `not a GeoTIFF (content type ${contentType ?? 'none'}); stopping` };
}

export interface Record_ {
  client: string;
  source: Omit<Source, 'folder'> & { url: string; coverage?: string };
  box: Box;
  started: string;
  updated: string;
  tiles: Record<string, { box: Box; bytes: number; sha256: string; at: string } | { box: Box; missing: string; at: string }>;
}

const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function args(argv: string[]): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) continue;
    const [k, v] = a.slice(2).split('=', 2) as [string, string | undefined];
    if (v !== undefined) out[k] = v;
    else if (argv[i + 1] && !argv[i + 1]!.startsWith('--')) out[k] = argv[++i]!;
    else out[k] = true;
  }
  return out;
}

async function get(url: string): Promise<{ status: number; type: string | null; body: Uint8Array }> {
  const res = await fetch(url, { headers: { 'user-agent': CLIENT, accept: 'image/tiff, application/octet-stream, */*;q=0.1' }, redirect: 'follow' });
  return { status: res.status, type: res.headers.get('content-type'), body: new Uint8Array(await res.arrayBuffer()) };
}

function show(url: string, r: { status: number; type: string | null; body: Uint8Array }): void {
  console.log(`GET ${url}`);
  console.log(`status ${r.status}; content type ${r.type ?? 'none'}; ${r.body.length.toLocaleString('en-AU')} bytes`);
  const head = r.body.slice(0, 4);
  const magic = [...head].map((b) => b.toString(16).padStart(2, '0')).join(' ');
  const tiff = judge(r.status, r.type, r.body);
  if (tiff.ok) console.log(`a GeoTIFF (first bytes ${magic})`);
  else {
    console.log(`verdict: ${tiff.reason}`);
    console.log(new TextDecoder('utf-8').decode(r.body.slice(0, 1500)));
  }
}

async function main(): Promise<void> {
  const a = args(process.argv.slice(2));
  const key = (a.source === 'copernicus' ? 'copernicus' : 'dem-h') as Source['key'];
  const src = SOURCES[key];
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const out = resolve(typeof a.out === 'string' ? a.out : join(repo, '..', 'web-gis-data', 'downloads', src.folder));
  const coverage = typeof a.coverage === 'string' ? a.coverage : '1';
  const box = withMargin(VICTORIA);
  const tiles = key === 'dem-h' ? tilesFor(box, src.tileDeg, 'demh1s').map((t) => ({ ...t, url: wcsUrl(GA_WCS, coverage, t.box, DEMH_PX) })) : copernicusTiles(box);
  const limit = typeof a.limit === 'string' ? Math.max(1, Number(a.limit)) : Infinity;
  const perTile = key === 'dem-h' ? DEMH_PX * DEMH_PX * 4 : 3600 * 3600 * 4 * 0.45;

  if (a['dry-run']) {
    console.log(`${src.name} (${src.publisher})`);
    console.log(`box with ${MARGIN_KM} km margin: ${box.join(', ')}`);
    console.log(`${tiles.length} tiles of ${src.tileDeg}°; about ${((tiles.length * perTile) / 1e9).toFixed(1)} GB (uncompressed float32 at most); into ${out}`);
    console.log(`first: ${tiles[0]!.url}`);
    return;
  }

  if (a.probe) {
    // ONE request: a tiny piece (0.01°, 36 x 36 cells) near Ballarat, or GetCapabilities with --probe capabilities.
    let url: string;
    if (key === 'copernicus') url = copernicusUrl(143, -38);
    else if (a.probe === 'capabilities') url = capabilitiesUrl(GA_WCS);
    else url = wcsUrl(GA_WCS, coverage, [143.85, -37.56, 143.86, -37.55], 36);
    if (key === 'copernicus') {
      // A HEAD-sized look: the first 64 kB only (a Range request) so the probe stays small.
      const res = await fetch(url, { headers: { 'user-agent': CLIENT, range: 'bytes=0-65535' } });
      const body = new Uint8Array(await res.arrayBuffer());
      show(url, { status: res.status === 206 ? 200 : res.status, type: res.headers.get('content-type'), body });
      console.log(`(range request: ${res.status}; whole file ${res.headers.get('content-range') ?? 'size not stated'})`);
      return;
    }
    show(url, await get(url));
    return;
  }

  mkdirSync(join(out, 'tiles'), { recursive: true });
  const recPath = join(out, 'download.json');
  const now = (): string => new Date().toISOString();
  const rec: Record_ = existsSync(recPath)
    ? (JSON.parse(readFileSync(recPath, 'utf8')) as Record_)
    : { client: CLIENT, source: { key: src.key, name: src.name, publisher: src.publisher, host: src.host, tileDeg: src.tileDeg, dataDate: src.dataDate, licence: src.licence, url: key === 'dem-h' ? GA_WCS : `https://${src.host}/`, ...(key === 'dem-h' ? { coverage } : {}) }, box, started: now(), updated: now(), tiles: {} };
  const saveRec = (): void => {
    rec.updated = now();
    writeFileSync(`${recPath}.part`, JSON.stringify(rec, null, 1));
    renameSync(`${recPath}.part`, recPath);
  };

  let done = 0;
  let fetched = 0;
  let lastAt = 0;
  for (const t of tiles) {
    if (fetched >= limit) break;
    const file = join(out, 'tiles', `${t.name}.tif`);
    if (rec.tiles[t.name]) {
      done++;
      continue;
    }
    if (existsSync(file)) {
      // Never overwritten: an existing tile is only checksummed and recorded.
      const b = new Uint8Array(readFileSync(file));
      rec.tiles[t.name] = { box: t.box, bytes: b.length, sha256: sha256(b), at: now() };
      saveRec();
      done++;
      continue;
    }
    let attempt = 0;
    for (;;) {
      const wait = 1000 - (Date.now() - lastAt);
      if (wait > 0) await sleep(wait);
      lastAt = Date.now();
      let r: Awaited<ReturnType<typeof get>>;
      try {
        r = await get(t.url);
      } catch (error) {
        if (++attempt > 3) throw new Error(`${t.name}: ${(error as Error).message} (stopped after 3 tries; run again to continue)`);
        console.log(`${t.name}: ${(error as Error).message}; trying again in ${5 * 3 ** (attempt - 1)} s`);
        await sleep(5000 * 3 ** (attempt - 1));
        continue;
      }
      const v = judge(r.status, r.type, r.body);
      if (v.ok) {
        if (existsSync(file)) throw new Error(`${file} appeared meanwhile; not overwritten`);
        writeFileSync(`${file}.part`, r.body);
        renameSync(`${file}.part`, file);
        rec.tiles[t.name] = { box: t.box, bytes: r.body.length, sha256: sha256(r.body), at: now() };
        saveRec();
        fetched++;
        done++;
        console.log(`${t.name}: ${(r.body.length / 1e6).toFixed(1)} MB (${done}/${tiles.length})`);
        break;
      }
      if (!v.stop && r.status === 404) {
        rec.tiles[t.name] = { box: t.box, missing: v.reason, at: now() };
        saveRec();
        done++;
        console.log(`${t.name}: ${v.reason}`);
        break;
      }
      if (!v.stop && r.status >= 500 && ++attempt <= 3) {
        console.log(`${t.name}: ${v.reason}; trying again in ${5 * 3 ** (attempt - 1)} s`);
        await sleep(5000 * 3 ** (attempt - 1));
        continue;
      }
      console.log(`${t.name}: ${v.reason}`);
      console.log(new TextDecoder('utf-8').decode(r.body.slice(0, 600)));
      process.exitCode = 2;
      return;
    }
  }
  const missing = tiles.filter((t) => !rec.tiles[t.name]).length;
  console.log(missing ? `${done} of ${tiles.length} tiles done; run again to continue.` : `All ${tiles.length} tiles recorded in ${recPath}. Next: python tools/build_terrain.py`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error((error as Error).message);
    process.exitCode = 1;
  });
}
