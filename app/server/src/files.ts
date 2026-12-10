// Small file helpers for the shared store: tolerant reads and atomic replace.
import { randomBytes } from 'node:crypto';
import { readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';

/** Waits before reading a file again that was half-written, locked or still arriving from a sync program. */
const READ_RETRY_MS = [100, 300];

/**
 * Reads a JSON file. In a synced shared folder (OneDrive, SharePoint, a network share) a file can be locked for a
 * moment or still be arriving; such a read is tried again twice (0.4 s in all) before the error is passed on.
 */
export async function readJson<T>(path: string): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return JSON.parse(await readFile(path, 'utf8')) as T;
    } catch (error) {
      const wait = READ_RETRY_MS[attempt];
      if (wait === undefined || !isSyncTrouble(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/**
 * How many shared-folder files are read at once. An online-only file holds one of Node's file threads (4 unless
 * UV_THREADPOOL_SIZE says otherwise) until it has been downloaded; one stays free so tiles and the rest keep loading.
 */
const READS_AT_ONCE = Math.max(2, (Number(process.env.UV_THREADPOOL_SIZE) || 4) - 1);
let readsRunning = 0;
const readsWaiting: (() => void)[] = [];

/** readJson for reading many files together: the callers start them all, a few run at a time. */
export async function readJsonLimited<T>(path: string): Promise<T> {
  if (readsRunning >= READS_AT_ONCE) await new Promise<void>((go) => readsWaiting.push(go));
  else readsRunning += 1;
  try {
    return await readJson<T>(path);
  } finally {
    const next = readsWaiting.shift();
    if (next) next(); // takes over this place
    else readsRunning -= 1;
  }
}

/** A read that failed because the file is half-written, locked or not fully synced yet (not because it is missing). */
export function isSyncTrouble(error: unknown): boolean {
  if (error instanceof SyntaxError) return true;
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' || code === 'EIO' || code === 'UNKNOWN';
}

/**
 * Copies a sync program leaves when two computers changed the same file before syncing ("0003-LAPTOP.json",
 * "0003 (1).json", "0003 (conflicted copy).json"): names that start like a version file but are not exactly one.
 */
export function versionConflictCopies(names: readonly string[]): string[] {
  return names.filter((n) => /^\d{4,}\D.*\.json$/i.test(n) && !/\.tmp-/.test(n));
}

/** Directory entries, or none if the folder does not exist. */
export async function listDir(path: string): Promise<string[]> {
  try {
    return await readdir(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/** Replaces a file atomically: readers see the old file or the new one, never half of one. */
export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const temp = `${path}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    await writeFile(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
    await renameWithRetry(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/**
 * On Windows a rename onto an existing file fails for a moment (EPERM / EBUSY / EACCES) while another program,
 * such as a virus scanner or a sync client, has the old file open. Try again a few times before giving up.
 */
async function renameWithRetry(from: string, to: string): Promise<void> {
  const waits = [10, 25, 50, 100, 200, 400];
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const wait = waits[attempt];
      if (wait === undefined || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

export const isMissing =(error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';
