// Statewide 150 m wind roses from the Bureau of Meteorology's BARRA-R2 reanalysis (owner-approved, 21 Nov 2026).
// Reads hourly eastward and northward wind at 150 m above ground for Victoria's grid squares (about 12 km) from the
// public NCI THREDDS server (OPeNDAP, no account), tallies each square's hours by direction, and builds one small
// file of wind roses the app reads locally. CC BY 4.0, Bureau of Meteorology.
//
//   node tools/download_barra_wind.ts --probe      # ONE small request (one square, one month); prints what came back
//   node tools/download_barra_wind.ts --dry-run    # the window, the requests and the expected size; no requests
//   node tools/download_barra_wind.ts              # download and tally (resumable; run again to continue)
//   node tools/download_barra_wind.ts --build      # tallies -> web-gis-data/index/wind-roses.json (no requests)
//   options: --first <year> --last <year> (default 2008 2017, the Global Wind Atlas period), --out <folder>
//            (default web-gis-data/downloads/barra-wind), --index <file>
//
// Rules kept: a generic client name; only grid index ranges are sent (the same Victoria window whatever is being
// worked on); certificates verified (Node's fetch); one request at a time with a pause; stops on 401 / 403 / 429 or
// a web page instead of data; never overwrites a file (".part" then rename); every answer checksummed (SHA-256) in
// download.json. The raw hourly values are not kept, only each month's tally by direction.
// Preliminary prospecting information only.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CLIENT = 'web-gis-prospecting/1.0';
export const HOST = 'thredds.nci.org.au';
const ROOT = `https://${HOST}/thredds/dodsC/ob53/output/reanalysis/AUS-11/BOM/ERA5/historical/hres/BARRA-R2/v1/1hr`;
/** Victoria's box (lon/lat), as the wind maps cover it; one grid square is added all round. */
export const VICTORIA: [number, number, number, number] = [140.96, -39.2, 149.98, -33.98];
export const VARS = ['ua150m', 'va150m'] as const;
/** Direction bins of 5 degrees starting at north ([0,5), [5,10) ...): they regroup exactly into 12, 24 or 36 sectors. */
export const BINS = 72;
export const SECTORS = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

export interface Grid {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  lons: number[];
  lats: number[];
}
export interface Packing {
  add_offset: number;
  scale_factor: number;
  fill: number;
}

export const fileUrl = (v: string, ym: string): string => `${ROOT}/${v}/latest/${v}_AUS-11_ERA5_historical_hres_BOM_BARRA-R2_v1_1hr_${ym}-${ym}.nc`;
export const hoursIn = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate() * 24;
export const monthsOf = (first: number, last: number): string[] => {
  const out: string[] = [];
  for (let y = first; y <= last; y++) for (let m = 1; m <= 12; m++) out.push(`${y}${String(m).padStart(2, '0')}`);
  return out;
};

/** The window of grid squares covering a box, with one square of margin. */
export function windowOf(lons: number[], lats: number[], box: [number, number, number, number]): Grid {
  const first = (a: number[], v: number): number => Math.max(0, a.findIndex((x) => x >= v) - 1);
  const last = (a: number[], v: number): number => {
    const i = a.findIndex((x) => x > v);
    return Math.min(a.length - 1, i < 0 ? a.length - 1 : i);
  };
  const x0 = first(lons, box[0]);
  const x1 = last(lons, box[2]);
  const y0 = first(lats, box[1]);
  const y1 = last(lats, box[3]);
  return { x0, x1, y0, y1, lons: lons.slice(x0, x1 + 1), lats: lats.slice(y0, y1 + 1) };
}

/** The packing of one variable, from an OPeNDAP .das answer. */
export function packingOf(das: string, v: string): Packing | null {
  const at = das.indexOf(`    ${v} {`);
  if (at < 0) return null;
  const block = das.slice(at).split('}')[0]!;
  const num = (k: string): number => Number((block.match(new RegExp(`${k} (-?[\\d.Ee+-]+);`)) ?? [])[1]);
  const p = { add_offset: num('add_offset'), scale_factor: num('scale_factor'), fill: num('_FillValue') };
  return Number.isFinite(p.add_offset) && Number.isFinite(p.scale_factor) ? p : null;
}

/** The Int32 array inside an OPeNDAP .dods answer (text header, "Data:", then length twice and big-endian values). */
export function dodsInt32(buf: Uint8Array, expected: number): Int32Array {
  const marker = new TextEncoder().encode('\nData:\n');
  let at = -1;
  outer: for (let i = 0; i < Math.min(buf.length - marker.length, 20000); i++) {
    for (let k = 0; k < marker.length; k++) if (buf[i + k] !== marker[k]) continue outer;
    at = i + marker.length;
    break;
  }
  if (at < 0) throw new Error('no data section in the answer');
  const view = new DataView(buf.buffer, buf.byteOffset + at, buf.length - at);
  const n = view.getUint32(0);
  if (n !== expected || view.getUint32(4) !== expected) throw new Error(`answer holds ${n} values, expected ${expected}`);
  if (view.byteLength < 8 + n * 4) throw new Error('answer is cut short');
  const out = new Int32Array(n);
  for (let i = 0; i < n; i++) out[i] = view.getInt32(8 + i * 4);
  return out;
}

/** Direction the wind comes FROM, degrees clockwise from north, from eastward (u) and northward (v) components. */
export const fromDeg = (u: number, v: number): number => ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360;

export interface Tally {
  count: Uint16Array;
  speed: Float32Array;
  cube: Float32Array;
}
/** One month's hours by square and direction bin: count, sum of speed, sum of speed cubed. */
export function tallyMonth(u: Int32Array, v: Int32Array, pu: Packing, pv: Packing, hours: number, cells: number): Tally {
  const t: Tally = { count: new Uint16Array(cells * BINS), speed: new Float32Array(cells * BINS), cube: new Float32Array(cells * BINS) };
  for (let h = 0; h < hours; h++) {
    const base = h * cells;
    for (let c = 0; c < cells; c++) {
      const ru = u[base + c]!;
      const rv = v[base + c]!;
      if (ru === pu.fill || rv === pv.fill) continue;
      const uu = ru * pu.scale_factor + pu.add_offset;
      const vv = rv * pv.scale_factor + pv.add_offset;
      const s = Math.hypot(uu, vv);
      const k = c * BINS + (Math.floor(fromDeg(uu, vv) / 5) % BINS);
      t.count[k]!++;
      t.speed[k]! += s;
      t.cube[k]! += s * s * s;
    }
  }
  return t;
}

/** 5-degree bins -> 12 sectors centred on 0, 30 ... 330 degrees. */
export function toSectors(bins: ArrayLike<number>, at: number): number[] {
  const out = new Array<number>(12).fill(0);
  for (let b = 0; b < BINS; b++) out[Math.floor(((b + 3) % BINS) / 6)]! += bins[at + b]!;
  return out;
}

const here = dirname(fileURLToPath(import.meta.url));
const dataRoot = resolve(here, '..', '..', 'web-gis-data');
const args = process.argv.slice(2);
const flag = (n: string): boolean => args.includes(`--${n}`);
const opt = (n: string, d: string): string => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1]! : d);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function get(url: string, ms = 600_000): Promise<{ status: number; type: string; body: Uint8Array }> {
  const c = new AbortController();
  const timer = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'user-agent': CLIENT }, signal: c.signal });
    return { status: r.status, type: r.headers.get('content-type') ?? '', body: new Uint8Array(await r.arrayBuffer()) };
  } finally {
    clearTimeout(timer);
  }
}
/** Tries three times; a refusal (401, 403, 429, a web page) stops everything. */
async function getOk(url: string, what: string): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await get(url);
      if (r.status === 401 || r.status === 403 || r.status === 429 || /text\/html/i.test(r.type)) {
        console.log(`${what}: refused (answer ${r.status}, ${r.type}). Stopping.`);
        process.exit(2);
      }
      if (r.status === 200) return r.body;
      console.log(`${what}: answer ${r.status} (attempt ${attempt})`);
    } catch (e) {
      console.log(`${what}: ${(e as Error).message} (attempt ${attempt})`);
    }
    if (attempt >= 3) {
      console.log(`${what}: giving up. Run again to continue.`);
      process.exit(1);
    }
    await sleep(10_000 * attempt);
  }
}
const text = (b: Uint8Array): string => new TextDecoder().decode(b);
function writeNew(path: string, data: Uint8Array | string): void {
  writeFileSync(`${path}.part`, data);
  renameSync(`${path}.part`, path);
}

async function loadGrid(out: string): Promise<Grid> {
  const path = join(out, 'grid.json');
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')) as Grid;
  const t = text(await getOk(`${fileUrl('ua150m', '200801')}.ascii?lat,lon`, 'grid'));
  const list = (name: string): number[] => {
    const i = t.indexOf(`\n${name}[`);
    return t.slice(t.indexOf('\n', i + 1) + 1).split('\n')[0]!.split(',').map(Number);
  };
  const grid = windowOf(list('lon'), list('lat'), VICTORIA);
  mkdirSync(out, { recursive: true });
  writeNew(path, JSON.stringify(grid));
  return grid;
}

async function download(): Promise<void> {
  const out = resolve(opt('out', join(dataRoot, 'downloads', 'barra-wind')));
  const months = monthsOf(Number(opt('first', '2008')), Number(opt('last', '2017')));
  if (flag('dry-run')) {
    const cells = 87 * 53;
    console.log(`${months.length} months x 2 variables = ${months.length * 2} data requests (+ as many small ones for the packing), about ${Math.round((cells * 744 * 4 * months.length * 2) / 1e9 * 10) / 10} GB in all, to ${out}`);
    return;
  }
  mkdirSync(out, { recursive: true });
  const grid = await loadGrid(out);
  const cols = grid.x1 - grid.x0 + 1;
  const rows = grid.y1 - grid.y0 + 1;
  const cells = cols * rows;
  console.log(`window: ${cols} x ${rows} squares, lon ${grid.lons[0]}..${grid.lons.at(-1)}, lat ${grid.lats[0]}..${grid.lats.at(-1)}`);
  const logPath = join(out, 'download.json');
  const log: Record<string, unknown> = existsSync(logPath) ? (JSON.parse(readFileSync(logPath, 'utf8')) as Record<string, unknown>) : {};
  if (flag('probe')) {
    const v = 'ua150m';
    const b = await getOk(`${fileUrl(v, '200801')}.dods?${v}.${v}[0:1:23][${grid.y0}][${grid.x0}]`, 'probe');
    console.log('probe ok:', b.length, 'bytes;', Array.from(dodsInt32(b, 24).slice(0, 4)).join(', '), '...');
    return;
  }
  let done = 0;
  for (const ym of months) {
    const tallyPath = join(out, `tally_${ym}.bin`);
    if (existsSync(tallyPath)) continue;
    const hours = hoursIn(Number(ym.slice(0, 4)), Number(ym.slice(4)));
    const t0 = Date.now();
    const got: { data: Int32Array; pack: Packing }[] = [];
    const record: Record<string, unknown> = { capturedAt: new Date().toISOString(), hours };
    for (const v of VARS) {
      const pack = packingOf(text(await getOk(`${fileUrl(v, ym)}.das`, `${v} ${ym} packing`)), v);
      if (!pack) throw new Error(`${v} ${ym}: no packing in the file description`);
      await sleep(300);
      const body = await getOk(`${fileUrl(v, ym)}.dods?${v}.${v}[0:1:${hours - 1}][${grid.y0}:1:${grid.y1}][${grid.x0}:1:${grid.x1}]`, `${v} ${ym}`);
      got.push({ data: dodsInt32(body, hours * cells), pack });
      record[v] = { bytes: body.length, sha256: createHash('sha256').update(body).digest('hex'), ...pack };
      await sleep(1000);
    }
    const t = tallyMonth(got[0]!.data, got[1]!.data, got[0]!.pack, got[1]!.pack, hours, cells);
    const bytes = new Uint8Array(t.count.byteLength + t.speed.byteLength + t.cube.byteLength);
    bytes.set(new Uint8Array(t.count.buffer), 0);
    bytes.set(new Uint8Array(t.speed.buffer), t.count.byteLength);
    bytes.set(new Uint8Array(t.cube.buffer), t.count.byteLength + t.speed.byteLength);
    writeNew(tallyPath, bytes);
    log[ym] = record;
    writeFileSync(logPath, JSON.stringify(log, null, 1));
    done++;
    console.log(`${ym} done in ${Math.round((Date.now() - t0) / 1000)} s (${done} this run)`);
  }
  console.log(`finished: ${readdirSync(out).filter((f) => /^tally_\d{6}\.bin$/.test(f)).length} months tallied in ${out}`);
}

function build(): void {
  const out = resolve(opt('out', join(dataRoot, 'downloads', 'barra-wind')));
  const index = resolve(opt('index', join(dataRoot, 'index', 'wind-roses.json')));
  const grid = JSON.parse(readFileSync(join(out, 'grid.json'), 'utf8')) as Grid;
  const cols = grid.x1 - grid.x0 + 1;
  const rows = grid.y1 - grid.y0 + 1;
  const n = cols * rows * BINS;
  const count = new Float64Array(n);
  const speed = new Float64Array(n);
  const cube = new Float64Array(n);
  const files = readdirSync(out).filter((f) => /^tally_\d{6}\.bin$/.test(f)).sort();
  if (!files.length) throw new Error('no monthly tallies yet');
  for (const f of files) {
    const b = readFileSync(join(out, f));
    if (b.length !== n * 10) throw new Error(`${f}: unexpected size ${b.length}`);
    const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
    const c = new Uint16Array(ab, 0, n);
    const s = new Float32Array(ab.slice(n * 2, n * 6));
    const q = new Float32Array(ab.slice(n * 6, n * 10));
    for (let i = 0; i < n; i++) {
      count[i]! += c[i]!;
      speed[i]! += s[i]!;
      cube[i]! += q[i]!;
    }
  }
  const r1 = (x: number): number => Math.round(x * 10) / 10;
  const freq: number[][] = [];
  const power: number[][] = [];
  const mean: number[] = [];
  let hours = 0;
  for (let c = 0; c < cols * rows; c++) {
    const k = toSectors(count, c * BINS);
    const s = toSectors(speed, c * BINS);
    const q = toSectors(cube, c * BINS);
    const total = k.reduce((a, x) => a + x, 0);
    const qTotal = q.reduce((a, x) => a + x, 0);
    hours = Math.max(hours, total);
    freq.push(k.map((x) => (total ? r1((100 * x) / total) : 0)));
    power.push(q.map((x) => (qTotal ? r1((100 * x) / qTotal) : 0)));
    mean.push(total ? r1(s.reduce((a, x) => a + x, 0) / total) : 0);
  }
  const product = {
    source: 'bom',
    sourceName: 'Bureau of Meteorology BARRA-R2',
    licence: 'CC BY 4.0',
    heightM: 150,
    period: `${files[0]!.slice(6, 10)}–${files.at(-1)!.slice(6, 10)}`,
    months: files.length,
    hours,
    builtAt: new Date().toISOString(),
    sectorsDeg: SECTORS,
    grid: { cols, rows, lons: grid.lons, lats: grid.lats },
    note: 'Row-major from the first latitude (south) and first longitude (west). freq: share of hours from each sector, %; power: share of wind power (speed cubed) from each sector, %; meanSpeed: m/s at 150 m.',
    freq,
    power,
    meanSpeed: mean,
  };
  if (existsSync(index)) renameSync(index, `${index}.${new Date().toISOString().replace(/[:.]/g, '-')}.bak`);
  mkdirSync(dirname(index), { recursive: true });
  writeNew(index, JSON.stringify(product));
  console.log(`wind roses for ${cols * rows} squares (${files.length} months, ${hours} hours) -> ${index}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (flag('build')) build();
  else await download();
}
