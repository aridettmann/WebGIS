// A coworker's install of the app (docs/dev/coworker-setup.md): is a newer version waiting in the team's install set?
// The install's installed.json names the installed version; install-source.txt names the install set, whose
// manifest.json the owner republishes. Checked at most every few minutes, by looking at the files' sizes and times
// (no outside request). "Update now" in the app, or opening Web GIS from the Desktop, brings the update in (launch.mjs).
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface AppUpdateStatus {
  /** The installed version ("YYYY-MM-DD HH:MM"), or null when unknown. */
  installed: string | null;
  /** A newer version in the install set, or null. */
  waiting: string | null;
}

const versionOf = (path: string): string | null => {
  try {
    const v = (JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown }).version;
    return typeof v === 'string' && v ? v : null;
  } catch {
    return null;
  }
};

const stamp = (path: string): string => {
  try {
    const s = statSync(path);
    return `${s.size}|${s.mtimeMs}`;
  } catch {
    return 'none';
  }
};

/** The manifest of the install set named in install-source.txt (first line), or null. */
function manifestPath(sourceFile: string): string | null {
  try {
    const line = readFileSync(sourceFile, 'utf8').replace(/^﻿/, '').split(/\r?\n/)[0]!.trim();
    return line ? join(line, 'manifest.json') : null;
  } catch {
    return null;
  }
}

/**
 * "Update now": starts the install's own launcher (launch.mjs update), which stops this server, brings the update in
 * from the team folder and starts the app again. False when this is not an install.
 */
export function startAppUpdate(installedPath: string, run: typeof spawn = spawn): boolean {
  const root = dirname(installedPath);
  const launcher = join(root, 'app', 'launch.mjs');
  if (!existsSync(launcher)) return false;
  const logs = join(root, 'private', 'logs');
  mkdirSync(logs, { recursive: true });
  const log = openSync(join(logs, 'update.log'), 'a');
  // From the install folder, not app\: app\ is swapped for the new one.
  const child = run(process.execPath, [launcher, 'update'], { cwd: root, env: process.env, detached: true, windowsHide: true, stdio: ['ignore', log, log] });
  child.unref();
  closeSync(log);
  return true;
}

/** Answers from cache until `everyMs` has passed; then re-reads a file only when its size or time changed. */
export function appUpdateWatcher(sourceFile: string, installedPath: string, everyMs = 3 * 60_000, now = (): number => Date.now()): () => AppUpdateStatus {
  let checkedAt = -Infinity;
  let seen = '';
  let answer: AppUpdateStatus = { installed: null, waiting: null };
  return () => {
    if (now() - checkedAt < everyMs) return answer;
    checkedAt = now();
    const manifest = manifestPath(sourceFile);
    const next = `${stamp(installedPath)}#${manifest ?? ''}#${manifest ? stamp(manifest) : ''}`;
    if (next !== seen) {
      seen = next;
      const installed = versionOf(installedPath);
      const published = manifest ? versionOf(manifest) : null;
      answer = { installed, waiting: published && published > (installed ?? '') ? published : null };
    }
    return answer;
  };
}
