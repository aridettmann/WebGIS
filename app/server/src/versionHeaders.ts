// What the AOI panel needs from each version file (who saved it, when, its label, which set-aside saves it merged),
// remembered so that opening an AOI does not read its whole history again: in the shared folder that is hundreds of
// files, some of them online-only. Version files are written once (layoutSaving.ts, exclusive create); the only thing
// that changes one afterwards is the sync program swapping two computers' saves, so an entry counts only while the
// file's size and modified time are the same. Kept in memory and in <localDataDir>/version-headers.json: this
// computer only, never in the shared folder. The file is only a shortcut: damaged or missing, it is built again.
import { mkdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { readJsonLimited, writeJsonAtomic } from './files.ts';

type Json = Record<string, unknown>;

export interface VersionHeader {
  savedAt: string;
  savedBy: string;
  savedByName?: unknown;
  label: string;
  mergedSetAside?: unknown;
}

interface Stamp {
  size: number;
  mtimeMs: number;
}
type Entry = Stamp & { header: VersionHeader };
type Derived = Stamp & { name: string; value: Json | null };

const SCHEMA = 1;
const FILE = 'version-headers.json';
/** Wait this long after a new entry before writing the file, so a long first read is written in a few batches. */
const WRITE_AFTER_MS = 1000;

const isRecord = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
const same = (a: Stamp, b: Stamp): boolean => a.size === b.size && a.mtimeMs === b.mtimeMs;

function headerOf(file: Json): VersionHeader {
  const header = { savedAt: file.savedAt, savedBy: file.savedBy, label: file.label } as VersionHeader;
  if (file.savedByName !== undefined) header.savedByName = file.savedByName;
  if (file.mergedSetAside !== undefined) header.mergedSetAside = file.mergedSetAside;
  return header;
}

/** An entry from the file, or null when it is not exactly what this module writes (the version is then read again). */
function checkEntry(v: unknown): Entry | null {
  if (!isRecord(v) || !Number.isFinite(v.size) || !Number.isFinite(v.mtimeMs) || !isRecord(v.header)) return null;
  const h = v.header;
  if (typeof h.savedAt !== 'string' || typeof h.savedBy !== 'string' || typeof h.label !== 'string') return null;
  return { size: v.size as number, mtimeMs: v.mtimeMs as number, header: headerOf(h) };
}

export class VersionHeaders {
  /** Where the entries are kept between restarts; null = in memory only. */
  readonly path: string | null;
  /** "versions" folder -> file name -> entry. */
  private readonly folders = new Map<string, Map<string, Entry>>();
  /** "versions" folder -> the derived result last asked for (the newest version's, for the AOI list). Memory only. */
  private readonly results = new Map<string, Derived>();
  private readonly reading = new Map<string, Promise<{ header: VersionHeader; derived: Json | null }>>();
  private loading: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(localDataDir: string | null = null) {
    this.path = localDataDir ? join(localDataDir, FILE) : null;
  }

  /** A version file's header fields; fails exactly as reading the file does (missing, half-synced, not JSON). */
  async header(path: string): Promise<VersionHeader> {
    await this.load();
    const at = await this.stamp(path);
    const hit = this.folders.get(dirname(path))?.get(basename(path));
    if (at && hit && same(hit, at)) return hit.header;
    return (await this.read(path, at)).header;
  }

  /** A version file's `derived` result (null when it has none). */
  async derived(path: string): Promise<Json | null> {
    await this.load();
    const at = await this.stamp(path);
    const hit = this.results.get(dirname(path));
    if (at && hit && hit.name === basename(path) && same(hit, at)) return hit.value;
    const { derived } = await this.read(path, at);
    if (at) this.results.set(dirname(path), { name: basename(path), ...at, value: derived });
    return derived;
  }

  /** Forgets versions that are no longer in a folder (`names`: what is in it now). */
  keepOnly(folder: string, names: readonly string[]): void {
    const known = this.folders.get(folder);
    if (!known || !names.length) return;
    const now = new Set(names);
    for (const name of known.keys()) if (!now.has(name) && known.delete(name)) this.writeSoon();
  }

  /** Writes what is not written yet (the server is closing; tests). */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      this.writing = this.writing.then(() => this.write());
    }
    await this.writing;
  }

  /** Taken before the file is read: if it changes in between, the entry will not match and is read again. */
  private async stamp(path: string): Promise<Stamp | null> {
    try {
      const { size, mtimeMs } = await stat(path);
      return { size, mtimeMs };
    } catch {
      return null; // the read that follows says what is wrong
    }
  }

  private read(path: string, at: Stamp | null): Promise<{ header: VersionHeader; derived: Json | null }> {
    const key = `${path}|${at?.size}|${at?.mtimeMs}`;
    const running = this.reading.get(key);
    if (running) return running;
    const run = (async () => {
      const file = await readJsonLimited<Json>(path);
      const header = headerOf(file);
      if (at) {
        const folder = dirname(path);
        let known = this.folders.get(folder);
        if (!known) this.folders.set(folder, (known = new Map()));
        known.set(basename(path), { ...at, header });
        this.writeSoon();
      }
      return { header, derived: (file.derived as Json | undefined) ?? null };
    })().finally(() => this.reading.delete(key));
    this.reading.set(key, run);
    return run;
  }

  private load(): Promise<void> {
    return (this.loading ??= (async () => {
      if (!this.path) return;
      try {
        const saved = JSON.parse(await readFile(this.path, 'utf8')) as unknown;
        if (!isRecord(saved) || saved.schema !== SCHEMA || !isRecord(saved.folders)) return;
        for (const [folder, files] of Object.entries(saved.folders)) {
          if (!isRecord(files)) continue;
          const known = new Map<string, Entry>();
          for (const [name, raw] of Object.entries(files)) {
            const entry = checkEntry(raw);
            if (entry) known.set(name, entry);
          }
          this.folders.set(folder, known);
        }
      } catch {
        // none yet, or damaged: the version files are read again and it is replaced
      }
    })());
  }

  private writeSoon(): void {
    if (!this.path || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.writing = this.writing.then(() => this.write());
    }, WRITE_AFTER_MS);
    this.timer.unref();
  }

  private async write(): Promise<void> {
    if (!this.path) return;
    try {
      await mkdir(dirname(this.path), { recursive: true });
      const folders = Object.fromEntries([...this.folders].map(([folder, files]) => [folder, Object.fromEntries(files)]));
      await writeJsonAtomic(this.path, { schema: SCHEMA, folders });
    } catch {
      // the disk is full or the file is held: still in memory, written again with the next new version
    }
  }
}

const open = new Map<string, VersionHeaders>();

/** The one cache of this server for a local data folder (the app makes more than one AoiStore). */
export function versionHeadersAt(localDataDir: string): VersionHeaders {
  const key = resolve(localDataDir);
  let found = open.get(key);
  if (!found) open.set(key, (found = new VersionHeaders(key)));
  return found;
}
