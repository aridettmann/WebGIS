// Statewide 150 m wind roses from the Bureau of Meteorology's BARRA-R2 reanalysis (owner-approved, 21 Nov 2026; the
// other states owner-approved 7 Dec 2026: NSW, Qld, SA, WA and Tasmania, about 57 GB of transfer, about 7 GB kept).
// Reads hourly eastward and northward wind at 150 m above ground for a state's grid squares (about 12 km) from the
// public NCI THREDDS server (OPeNDAP, no account), tallies each square's hours by direction, and builds one small
// file of wind roses the app reads locally. CC BY 4.0, Bureau of Meteorology.
//
//   node tools/download_barra_wind.ts --probe      # ONE small request (one square, one month); prints what came back
//   node tools/download_barra_wind.ts --dry-run    # the window, the requests and the expected size; no requests
//   node tools/download_barra_wind.ts              # download and tally (resumable; run again to continue)
//   node tools/download_barra_wind.ts --build      # tallies -> web-gis-data/index/wind-roses.json (no requests)
//   options: --first <year> --last <year> (default 2008 2017, the Global Wind Atlas period), --out <folder>
//            (default web-gis-data/downloads/barra-wind), --index <file>
//            --state nsw|qld|sa|wa|tas: another state (its own box, folder downloads/barra-wind-<state> and index
//            index/wind-roses-<state>.json). Without --state everything is exactly as before (Victoria).
//
// With --state each month's tally also holds, per square, the hours, speed sum and speed-cubed sum of the DAYTIME
// hours (local standard time of the state, no daylight saving: 07:00 to 18:59 is day, 19:00 to 06:59 night; BARRA's
// hourly winds are instantaneous values on the hour, UTC), so --build also gives the mean, day and night speeds.
// Those tallies are stored compactly: byte-shuffled and gzipped (tally_YYYYMM.bin.gz, format in encodeTally).
//
// Rules kept: a generic client name; only grid index ranges are sent (the same state window whatever is being
// worked on); certificates verified (Node's fetch); one request at a time with a pause; stops on 401 / 403 / 429 or
// a web page instead of data; never overwrites a file (".part" then rename); every answer checksummed (SHA-256) in
// download.json. The raw hourly values are not kept, only each month's tally by direction.
// BARRA-R2 also has 50 m, 100 m, 200 m and 250 m winds (ua50m/va50m, ua100m/va100m ...) for a future shear map;
// not downloaded. Preliminary prospecting information only.
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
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

export interface StateArea {
  name: string;
  /** lon/lat box (west, south, east, north); one grid square is added all round. */
  box: [number, number, number, number];
  /** Local standard time minus UTC, hours (no daylight saving). */
  utcOffset: number;
}
/** The other states: the boxes are catalog/states.json's bounds (Tasmania: main island, King Island and the Furneaux
 * Group; Macquarie Island left out). Broken Hill keeps NSW's time zone here (it uses South Australia's). */
export const STATES: Record<string, StateArea> = {
  nsw: { name: 'New South Wales', box: [140.95, -37.55, 153.7, -28.1], utcOffset: 10 },
  qld: { name: 'Queensland', box: [137.9, -29.3, 153.7, -10.0], utcOffset: 10 },
  sa: { name: 'South Australia', box: [128.95, -38.1, 141.05, -25.95], utcOffset: 9.5 },
  wa: { name: 'Western Australia', box: [112.9, -35.2, 129.05, -13.6], utcOffset: 8 },
  tas: { name: 'Tasmania', box: [143.8, -43.7, 148.5, -39.4], utcOffset: 10 },
};
/** Daytime: local standard time from DAY_FROM (inclusive) to DAY_TO (exclusive), hours. */
export const DAY_FROM = 7;
export const DAY_TO = 19;
/** BARRA-R2 AUS-11's grid spacing and first square (as read from the server): used only for --dry-run's estimate. */
export const AXIS = { lon0: 88.48, lat0: -57.97, step: 0.11 };

/** True when hour h of a month (the month's first value is 00:00 UTC on the 1st, then hourly) is local daytime. */
export function isDayHour(h: number, utcOffset: number): boolean {
  const local = (((h + utcOffset) % 24) + 24) % 24;
  return local >= DAY_FROM && local < DAY_TO;
}

/** --dry-run's estimate for a box: squares, data requests, bytes sent to us, and the tallies kept. */
export function estimate(box: [number, number, number, number], months: number): { cols: number; rows: number; cells: number; requests: number; transferBytes: number; keptBytes: number } {
  const axis = (from: number, to: number, start: number): number[] => {
    const out: number[] = [];
    for (let i = Math.floor((from - 1 - start) / AXIS.step); start + i * AXIS.step <= to + 1; i++) out.push(Math.round((start + i * AXIS.step) * 100) / 100);
    return out;
  };
  const g = windowOf(axis(box[0], box[2], AXIS.lon0), axis(box[1], box[3], AXIS.lat0), box);
  const cols = g.x1 - g.x0 + 1;
  const rows = g.y1 - g.y0 + 1;
  const cells = cols * rows;
  // 730.5 hours a month on average; 4 bytes a value; two variables. Kept: the tally uncompressed (gzip saves some).
  return { cols, rows, cells, requests: months * 4, transferBytes: cells * 730.5 * 4 * 2 * months, keptBytes: cells * (BINS * 10 + 10) * months };
}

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
/** A state's tally: as Tally, plus each square's daytime hours, speed sum and speed-cubed sum (night = all - day). */
export interface DayTally extends Tally {
  dayCount: Uint16Array;
  daySpeed: Float32Array;
  dayCube: Float32Array;
}
/** One month's hours by square and direction bin: count, sum of speed, sum of speed cubed. With `isDay` (hour of the
 * month -> daytime?) each square's daytime hours are tallied too. */
export function tallyMonth(u: Int32Array, v: Int32Array, pu: Packing, pv: Packing, hours: number, cells: number): Tally;
export function tallyMonth(u: Int32Array, v: Int32Array, pu: Packing, pv: Packing, hours: number, cells: number, isDay: (h: number) => boolean): DayTally;
export function tallyMonth(u: Int32Array, v: Int32Array, pu: Packing, pv: Packing, hours: number, cells: number, isDay?: (h: number) => boolean): Tally | DayTally {
  const t: Tally = { count: new Uint16Array(cells * BINS), speed: new Float32Array(cells * BINS), cube: new Float32Array(cells * BINS) };
  const d = isDay ? { dayCount: new Uint16Array(cells), daySpeed: new Float32Array(cells), dayCube: new Float32Array(cells) } : null;
  for (let h = 0; h < hours; h++) {
    const base = h * cells;
    const day = d !== null && isDay!(h);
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
      if (day) {
        d.dayCount[c]!++;
        d.daySpeed[c]! += s;
        d.dayCube[c]! += s * s * s;
      }
    }
  }
  return d ? { ...t, ...d } : t;
}

/** Byte shuffle: all first bytes of each `size`-byte value, then all second bytes ... (floats compress far better). */
export function shuffle(b: Uint8Array, size: number): Uint8Array {
  const n = b.length / size;
  const out = new Uint8Array(b.length);
  for (let i = 0; i < n; i++) for (let k = 0; k < size; k++) out[k * n + i] = b[i * size + k]!;
  return out;
}
export function unshuffle(b: Uint8Array, size: number): Uint8Array {
  const n = b.length / size;
  const out = new Uint8Array(b.length);
  for (let i = 0; i < n; i++) for (let k = 0; k < size; k++) out[i * size + k] = b[k * n + i]!;
  return out;
}
const bytesOf = (a: Uint16Array | Float32Array): Uint8Array => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
/** A state's month on disk (tally_YYYYMM.bin.gz): gzip of [the uint16 arrays count (cells*72) then dayCount (cells),
 * byte-shuffled in 2] followed by [the float32 arrays speed, cube (cells*72 each), daySpeed, dayCube (cells each),
 * byte-shuffled in 4]; all little-endian, squares row-major from the south-west, bins of 5 degrees from north. */
export function encodeTally(t: DayTally): Uint8Array {
  const ints = new Uint8Array(t.count.byteLength + t.dayCount.byteLength);
  ints.set(bytesOf(t.count), 0);
  ints.set(bytesOf(t.dayCount), t.count.byteLength);
  const floats = new Uint8Array(t.speed.byteLength * 2 + t.daySpeed.byteLength * 2);
  let at = 0;
  for (const a of [t.speed, t.cube, t.daySpeed, t.dayCube]) {
    floats.set(bytesOf(a), at);
    at += a.byteLength;
  }
  const all = new Uint8Array(ints.length + floats.length);
  all.set(shuffle(ints, 2), 0);
  all.set(shuffle(floats, 4), ints.length);
  return gzipSync(all, { level: 9 });
}
export function decodeTally(gz: Uint8Array, cells: number): DayTally {
  const all = gunzipSync(gz);
  const intBytes = cells * (BINS + 1) * 2;
  const floatBytes = cells * (BINS * 2 + 2) * 4;
  if (all.length !== intBytes + floatBytes) throw new Error(`tally holds ${all.length} bytes, expected ${intBytes + floatBytes}`);
  const ints = unshuffle(all.subarray(0, intBytes), 2);
  const floats = unshuffle(all.subarray(intBytes), 4);
  const n = cells * BINS;
  return {
    count: new Uint16Array(ints.buffer, 0, n),
    dayCount: new Uint16Array(ints.buffer, n * 2, cells),
    speed: new Float32Array(floats.buffer, 0, n),
    cube: new Float32Array(floats.buffer, n * 4, n),
    daySpeed: new Float32Array(floats.buffer, n * 8, cells),
    dayCube: new Float32Array(floats.buffer, n * 8 + cells * 4, cells),
  };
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

/** --state's value (null: Victoria, as before); stops on an unknown state. */
function stateArg(): string | null {
  if (!args.includes('--state')) return null;
  const s = (args[args.indexOf('--state') + 1] ?? '').toLowerCase();
  if (!STATES[s]) {
    console.log(`--state must be one of ${Object.keys(STATES).join(', ')} (Victoria: leave --state out).`);
    process.exit(1);
  }
  return s;
}
const VIC_FOLDER = (): string => resolve(join(dataRoot, 'downloads', 'barra-wind'));
/** The download folder: Victoria's as before, else downloads/barra-wind-<state>; a state may never use Victoria's. */
function outFolder(state: string | null): string {
  const out = resolve(opt('out', join(dataRoot, 'downloads', state ? `barra-wind-${state}` : 'barra-wind')));
  if (state && out.toLowerCase() === VIC_FOLDER().toLowerCase()) {
    console.log("Victoria's folder is never used for another state; choose another --out.");
    process.exit(1);
  }
  return out;
}
const tallyName = (state: string | null, ym: string): string => (state ? `tally_${ym}.bin.gz` : `tally_${ym}.bin`);
const tallyFiles = (out: string, state: string | null): string[] =>
  readdirSync(out).filter((f) => (state ? /^tally_\d{6}\.bin\.gz$/ : /^tally_\d{6}\.bin$/).test(f)).sort();

async function loadGrid(out: string, state: string | null): Promise<Grid> {
  const path = join(out, 'grid.json');
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')) as Grid;
  const t = text(await getOk(`${fileUrl('ua150m', '200801')}.ascii?lat,lon`, 'grid'));
  const list = (name: string): number[] => {
    const i = t.indexOf(`\n${name}[`);
    return t.slice(t.indexOf('\n', i + 1) + 1).split('\n')[0]!.split(',').map(Number);
  };
  const area = state ? STATES[state]! : null;
  const grid = windowOf(list('lon'), list('lat'), area ? area.box : VICTORIA);
  mkdirSync(out, { recursive: true });
  writeNew(path, JSON.stringify(area ? { ...grid, state, box: area.box, utcOffset: area.utcOffset } : grid));
  return grid;
}

async function download(): Promise<void> {
  const state = stateArg();
  const out = outFolder(state);
  const months = monthsOf(Number(opt('first', '2008')), Number(opt('last', '2017')));
  if (flag('dry-run')) {
    if (!state) {
      const cells = 87 * 53;
      console.log(`${months.length} months x 2 variables = ${months.length * 2} data requests (+ as many small ones for the packing), about ${Math.round((cells * 744 * 4 * months.length * 2) / 1e9 * 10) / 10} GB in all, to ${out}`);
      return;
    }
    const e = estimate(STATES[state]!.box, months.length);
    // Victoria's run: 4,200 squares a month in about 14 s with the pauses, about 2.3 MB/s.
    const hours = e.transferBytes / 2.3e6 / 3600 + (months.length * 2.6) / 3600;
    console.log(`${STATES[state]!.name}: about ${e.cols} x ${e.rows} = ${e.cells} squares; ${months.length} months x 2 variables = ${months.length * 2} data requests (+ as many small ones for the packing); about ${Math.round(e.transferBytes / 1e8) / 10} GB sent to us, about ${Math.round(e.keptBytes / 1e6)} MB of tallies kept before compression, about ${Math.round(hours * 10) / 10} hours at Victoria's rate; to ${out}`);
    return;
  }
  mkdirSync(out, { recursive: true });
  const grid = await loadGrid(out, state);
  const cols = grid.x1 - grid.x0 + 1;
  const rows = grid.y1 - grid.y0 + 1;
  const cells = cols * rows;
  console.log(`${state ? `${STATES[state]!.name} ` : ''}window: ${cols} x ${rows} squares, lon ${grid.lons[0]}..${grid.lons.at(-1)}, lat ${grid.lats[0]}..${grid.lats.at(-1)}`);
  const logPath = join(out, 'download.json');
  const log: Record<string, unknown> = existsSync(logPath) ? (JSON.parse(readFileSync(logPath, 'utf8')) as Record<string, unknown>) : {};
  if (flag('probe')) {
    const v = 'ua150m';
    const b = await getOk(`${fileUrl(v, '200801')}.dods?${v}.${v}[0:1:23][${grid.y0}][${grid.x0}]`, 'probe');
    console.log('probe ok:', b.length, 'bytes;', Array.from(dodsInt32(b, 24).slice(0, 4)).join(', '), '...');
    if (state) {
      await sleep(1000);
      // The day/night split counts the month's first value as 00:00 UTC on the 1st: check it (days since 1950-01-01).
      const tt = text(await getOk(`${fileUrl(v, '200801')}.ascii?time[0:1:1]`, 'probe time'));
      const first = Number(tt.trim().split('\n').at(-1)!.split(',')[0]);
      const expected = (Date.UTC(2008, 0, 1) - Date.UTC(1950, 0, 1)) / 86_400_000;
      console.log(`first time value ${first} days since 1950-01-01 (00:00 UTC on 1 Jan 2008 is ${expected}): ${first === expected ? 'as assumed' : 'NOT as assumed; do not download'}`);
    }
    return;
  }
  const area = state ? STATES[state]! : null;
  let done = 0;
  for (const ym of months) {
    const tallyPath = join(out, tallyName(state, ym));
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
    let bytes: Uint8Array;
    if (area) {
      bytes = encodeTally(tallyMonth(got[0]!.data, got[1]!.data, got[0]!.pack, got[1]!.pack, hours, cells, (h) => isDayHour(h, area.utcOffset)));
      record.tally = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    } else {
      const t = tallyMonth(got[0]!.data, got[1]!.data, got[0]!.pack, got[1]!.pack, hours, cells);
      bytes = new Uint8Array(t.count.byteLength + t.speed.byteLength + t.cube.byteLength);
      bytes.set(new Uint8Array(t.count.buffer), 0);
      bytes.set(new Uint8Array(t.speed.buffer), t.count.byteLength);
      bytes.set(new Uint8Array(t.cube.buffer), t.count.byteLength + t.speed.byteLength);
    }
    writeNew(tallyPath, bytes);
    log[ym] = record;
    writeFileSync(logPath, JSON.stringify(log, null, 1));
    done++;
    console.log(`${state ? `${state} ` : ''}${ym} done in ${Math.round((Date.now() - t0) / 1000)} s (${done} this run)`);
  }
  console.log(`finished: ${tallyFiles(out, state).length} months tallied in ${out}`);
}

const r1 = (x: number): number => Math.round(x * 10) / 10;
const r2 = (x: number): number => Math.round(x * 100) / 100;

/** A state's wind roses plus mean, day and night speeds from its monthly tallies (pure; used by --build --state). */
export function buildStateProduct(grid: Grid, tallies: { ym: string; gz: Uint8Array }[], state: string, builtAt: string): Record<string, unknown> {
  const cols = grid.x1 - grid.x0 + 1;
  const rows = grid.y1 - grid.y0 + 1;
  const cells = cols * rows;
  const n = cells * BINS;
  const count = new Float64Array(n);
  const speed = new Float64Array(n);
  const cube = new Float64Array(n);
  const dCount = new Float64Array(cells);
  const dSpeed = new Float64Array(cells);
  for (const { gz } of tallies) {
    const t = decodeTally(gz, cells);
    for (let i = 0; i < n; i++) {
      count[i]! += t.count[i]!;
      speed[i]! += t.speed[i]!;
      cube[i]! += t.cube[i]!;
    }
    for (let c = 0; c < cells; c++) {
      dCount[c]! += t.dayCount[c]!;
      dSpeed[c]! += t.daySpeed[c]!;
    }
  }
  const freq: number[][] = [];
  const power: number[][] = [];
  const mean: number[] = [];
  const dayMean: (number | null)[] = [];
  const nightMean: (number | null)[] = [];
  let hours = 0;
  let dayHours = 0;
  for (let c = 0; c < cells; c++) {
    const k = toSectors(count, c * BINS);
    const q = toSectors(cube, c * BINS);
    const total = k.reduce((a, x) => a + x, 0);
    const qTotal = q.reduce((a, x) => a + x, 0);
    let sTotal = 0;
    for (let b = 0; b < BINS; b++) sTotal += speed[c * BINS + b]!;
    hours = Math.max(hours, total);
    dayHours = Math.max(dayHours, dCount[c]!);
    freq.push(k.map((x) => (total ? r1((100 * x) / total) : 0)));
    power.push(q.map((x) => (qTotal ? r1((100 * x) / qTotal) : 0)));
    mean.push(total ? r2(sTotal / total) : 0);
    const nights = total - dCount[c]!;
    dayMean.push(dCount[c]! ? r2(dSpeed[c]! / dCount[c]!) : null);
    nightMean.push(nights ? r2((sTotal - dSpeed[c]!) / nights) : null);
  }
  const area = STATES[state]!;
  const yms = tallies.map((t) => t.ym).sort();
  return {
    source: 'bom',
    sourceName: 'Bureau of Meteorology BARRA-R2',
    licence: 'CC BY 4.0',
    state,
    stateName: area.name,
    heightM: 150,
    period: `${yms[0]!.slice(0, 4)}–${yms.at(-1)!.slice(0, 4)}`,
    months: tallies.length,
    hours,
    builtAt,
    sectorsDeg: SECTORS,
    grid: { cols, rows, lons: grid.lons, lats: grid.lats },
    dayNight: {
      utcOffsetHours: area.utcOffset,
      day: `${String(DAY_FROM).padStart(2, '0')}:00 to ${String(DAY_TO - 1).padStart(2, '0')}:59 local standard time (UTC+${area.utcOffset}, no daylight saving)`,
      night: `${String(DAY_TO).padStart(2, '0')}:00 to ${String(DAY_FROM - 1).padStart(2, '0')}:59 local standard time`,
      dayHours,
      nightHours: hours - dayHours,
    },
    note: 'Row-major from the first latitude (south) and first longitude (west). freq: share of hours from each sector, %; power: share of wind power (speed cubed) from each sector, %; meanSpeed, daySpeed, nightSpeed: mean of the hourly speeds, m/s at 150 m (BARRA-R2, about 12 km squares). Preliminary prospecting information only.',
    freq,
    power,
    meanSpeed: mean,
    daySpeed: dayMean,
    nightSpeed: nightMean,
  };
}

function build(): void {
  const state = stateArg();
  const out = outFolder(state);
  const index = resolve(opt('index', join(dataRoot, 'index', state ? `wind-roses-${state}.json` : 'wind-roses.json')));
  const grid = JSON.parse(readFileSync(join(out, 'grid.json'), 'utf8')) as Grid;
  if (state) {
    const files = tallyFiles(out, state);
    if (!files.length) throw new Error('no monthly tallies yet');
    const product = buildStateProduct(grid, files.map((f) => ({ ym: f.slice(6, 12), gz: readFileSync(join(out, f)) })), state, new Date().toISOString());
    if (existsSync(index)) renameSync(index, `${index}.${new Date().toISOString().replace(/[:.]/g, '-')}.bak`);
    mkdirSync(dirname(index), { recursive: true });
    writeNew(index, JSON.stringify(product));
    console.log(`wind roses and mean/day/night speeds for ${(product.freq as unknown[]).length} squares (${files.length} months, ${product.hours} hours) -> ${index}`);
    return;
  }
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
