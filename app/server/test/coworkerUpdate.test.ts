// A coworker's install from the team's install set (tools/coworker/installer.mjs; docs/dev/coworker-setup.md): which
// files are brought in, copy-check-swap, resuming, a half-synced set, the settings written from the set's location,
// and "an update is waiting" (server). Temporary folders only; tar.exe (Windows 10/11) makes and unpacks the zip.
// Making the Desktop shortcut starts PowerShell, which can take seconds on a busy laptop: generous time limits.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appUpdateWatcher, startAppUpdate } from '../src/appUpdate.ts';
import { copyVerified, planInstall, runInstall, type InstallManifest } from '../../../tools/coworker/installer.mjs';

const sha = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');
const entryOf = (path: string) => {
  const b = readFileSync(path);
  return { size: b.length, sha256: sha(b) };
};
const put = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

/** A team folder with an install set (app.zip, a tile, a manifest) and a Shared store; a local install folder. */
function teamFolder(version = '2026-11-22 01:00') {
  const base = mkdtempSync(join(tmpdir(), 'webgis-install-'));
  const team = join(base, 'Company Name', 'Site - Documents', '18 Web GIS');
  const set = join(team, 'Coworker install');
  mkdirSync(join(team, 'Shared store', 'aois'), { recursive: true });
  const app = join(base, 'app-src');
  for (const f of ['launch.mjs', 'installer.mjs', 'watchdog.mjs', 'geometry-hooks.mjs']) put(join(app, f), `// ${f}`);
  put(join(app, 'webgis.config.json'), '{}');
  put(join(app, 'app', 'server', 'src', 'main.ts'), '// main v1');
  mkdirSync(set, { recursive: true });
  const zip = spawnSync(join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe'), ['-a', '-cf', join(set, 'app.zip'), '-C', app, '.'], { encoding: 'utf8' });
  if (zip.status !== 0) throw new Error(`tar could not make the zip: ${zip.stderr}`);
  put(join(set, 'data', 'tiles', 'roads.pmtiles'), 'roads v1');
  put(join(set, 'data', 'tiles', 'big.values'), 'big unchanged');
  put(join(set, 'installer.mjs'), '// the installer');
  const manifest: InstallManifest = { version, files: {} };
  for (const rel of ['app.zip', 'data/tiles/roads.pmtiles', 'data/tiles/big.values', 'installer.mjs']) manifest.files[rel] = entryOf(join(set, rel));
  writeFileSync(join(set, 'manifest.json'), JSON.stringify(manifest));
  const dest = join(base, 'local', 'WebGIS');
  const desktop = join(base, 'Desktop');
  mkdirSync(desktop, { recursive: true });
  return { base, team, set, dest, desktop, manifest, app };
}

const quietly = async (opts: Parameters<typeof runInstall>[0]) => {
  const lines: string[] = [];
  process.env.WEBGIS_DESKTOP_DIR = opts.dest + '-desktop';
  process.env.WEBGIS_NO_AUTOSTART = '1'; // never a real sign-in task from a test
  mkdirSync(process.env.WEBGIS_DESKTOP_DIR, { recursive: true });
  const r = await runInstall({ ...opts, start: false, log: (l) => lines.push(l) });
  return { ...r, lines };
};

describe('"Update now"', () => {
  it('starts the install\'s launcher from the install folder; not where there is no install', () => {
    const base = mkdtempSync(join(tmpdir(), 'webgis-update-'));
    const calls: unknown[][] = [];
    const run = ((...args: unknown[]) => (calls.push(args), { unref: () => undefined })) as unknown as Parameters<typeof startAppUpdate>[1];
    expect(startAppUpdate(join(base, 'installed.json'), run)).toBe(false);
    put(join(base, 'app', 'launch.mjs'), '// launcher');
    expect(startAppUpdate(join(base, 'installed.json'), run)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]![1]).toEqual([join(base, 'app', 'launch.mjs'), 'update']);
    expect(calls[0]![2]).toMatchObject({ cwd: base, detached: true });
  });
});

describe('which files are brought in', () => {
  it('those whose checksum differs or are missing, app first, never the scripts the set runs from', () => {
    const m: InstallManifest = {
      version: '2026-11-22 02:00',
      files: {
        'app.zip': { size: 10, sha256: 'a2' },
        'data/tiles/big.values': { size: 1000, sha256: 'b1' },
        'data/tiles/new.pmtiles': { size: 5, sha256: 'n1' },
        'installer.mjs': { size: 1, sha256: 'i2' },
        'Install or update Web GIS.cmd': { size: 1, sha256: 'c2' },
      },
    };
    const installed = { version: '2026-11-22 01:00', files: { 'app.zip': { size: 10, sha256: 'a1' }, 'data/tiles/big.values': { size: 1000, sha256: 'b1' } } };
    expect(planInstall(m, installed)).toEqual({ version: '2026-11-22 02:00', todo: ['app.zip', 'data/tiles/new.pmtiles'], bytes: 15, newer: true });
    expect(planInstall(m, installed, (rel) => rel !== 'data/tiles/big.values').todo).toContain('data/tiles/big.values'); // deleted by hand
    expect(planInstall({ ...m, version: '2026-11-22 01:00' }, installed).newer).toBe(false);
  });

  it('copies through a temporary name and keeps nothing that does not match', async () => {
    const { set, base } = teamFolder();
    const want = entryOf(join(set, 'data', 'tiles', 'roads.pmtiles'));
    const out = join(base, 'x', 'roads.pmtiles');
    expect((await copyVerified(join(set, 'data', 'tiles', 'roads.pmtiles'), out, want)).ok).toBe(true);
    expect(readFileSync(out, 'utf8')).toBe('roads v1');
    const bad = await copyVerified(join(set, 'data', 'tiles', 'roads.pmtiles'), join(base, 'y', 'roads.pmtiles'), { size: 99, sha256: want.sha256 });
    expect(bad).toEqual({ ok: false, why: 'still syncing (not complete yet)' });
    expect(readdirSync(join(base, 'y'))).toEqual([]);
    expect((await copyVerified(join(set, 'nope'), join(base, 'z'), want)).why).toMatch(/not in the shared folder yet/);
  });
});

describe('installing and updating', { timeout: 60_000 }, () => {
  it('installs into its own folder and writes the settings from where the install set is', async () => {
    const { set, team, dest } = teamFolder();
    const r = await quietly({ src: set, dest });
    expect(r.code).toBe(0);
    expect(r.version).toBe('2026-11-22 01:00');
    expect(readFileSync(join(dest, 'app', 'app', 'server', 'src', 'main.ts'), 'utf8')).toBe('// main v1');
    expect(readFileSync(join(dest, 'data', 'tiles', 'roads.pmtiles'), 'utf8')).toBe('roads v1');
    expect(readFileSync(join(dest, 'shared-folder.txt'), 'utf8').trim()).toBe(join(team, 'Shared store'));
    expect(readFileSync(join(dest, 'install-source.txt'), 'utf8').trim()).toBe(set);
    expect(existsSync(join(dest, 'Start Web GIS.cmd'))).toBe(true);
    expect(readdirSync(dest + '-desktop').some((f) => f.startsWith('Web GIS'))).toBe(true);
    expect(r.lines.join('\n')).toMatch(/your own folder/);
    // Nothing changed: nothing copied.
    const again = await quietly({ src: set, dest });
    expect(again.lines.join('\n')).toMatch(/up to date/);
  });

  it('an update brings in only the changed files', async () => {
    const { set, dest, manifest } = teamFolder();
    await quietly({ src: set, dest });
    put(join(set, 'data', 'tiles', 'roads.pmtiles'), 'roads v2');
    const next = { ...manifest, version: '2026-11-22 03:00', files: { ...manifest.files, 'data/tiles/roads.pmtiles': entryOf(join(set, 'data', 'tiles', 'roads.pmtiles')) } };
    writeFileSync(join(set, 'manifest.json'), JSON.stringify(next));
    const r = await quietly({ src: set, dest });
    expect(r.code).toBe(0);
    expect(r.lines.join('\n')).toMatch(/Updating Web GIS 2026-11-22 03:00: 1 file/);
    expect(readFileSync(join(dest, 'data', 'tiles', 'roads.pmtiles'), 'utf8')).toBe('roads v2');
    expect(JSON.parse(readFileSync(join(dest, 'installed.json'), 'utf8')).version).toBe('2026-11-22 03:00');
  });

  it('a file still syncing is left for next time; the rest is installed and the app can start', async () => {
    const { set, dest, manifest } = teamFolder();
    writeFileSync(join(set, 'manifest.json'), JSON.stringify({ ...manifest, files: { ...manifest.files, 'data/tiles/roads.pmtiles': { size: 99, sha256: 'x' } } }));
    const r = await quietly({ src: set, dest });
    expect(r.code).toBe(2);
    expect(r.lines.join('\n')).toMatch(/could not be brought in yet/);
    expect(existsSync(join(dest, 'data', 'tiles', 'roads.pmtiles'))).toBe(false);
    expect(existsSync(join(dest, 'data', 'tiles', 'big.values'))).toBe(true);
    const installed = JSON.parse(readFileSync(join(dest, 'installed.json'), 'utf8'));
    expect(installed.version).toBe(''); // not finished: the version is not recorded
    expect(Object.keys(installed.files)).toContain('app.zip'); // but what arrived is (a new run carries on)
    // Synced now: the next run finishes it.
    writeFileSync(join(set, 'manifest.json'), JSON.stringify(manifest));
    expect((await quietly({ src: set, dest })).code).toBe(0);
    expect(readFileSync(join(dest, 'data', 'tiles', 'roads.pmtiles'), 'utf8')).toBe('roads v1');
  });

  it('a manifest that cannot be read, with nothing installed yet, says so and does not start', async () => {
    const { set, dest } = teamFolder();
    writeFileSync(join(set, 'manifest.json'), '{ "version": ');
    const realSetTimeout = globalThis.setTimeout;
    // Skip the installer's waits (it tries for 30 s while a manifest syncs).
    globalThis.setTimeout = ((fn: () => void) => realSetTimeout(fn, 0)) as typeof setTimeout;
    try {
      const r = await quietly({ src: set, dest });
      expect(r.code).toBe(1);
      expect(r.lines.join('\n')).toMatch(/still syncing/);
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
  });
});

describe('"an update is waiting" (server)', { timeout: 60_000 }, () => {
  it('compares the install set\'s version with the installed one, re-checking only every few minutes', async () => {
    const { set, dest, manifest } = teamFolder();
    await quietly({ src: set, dest });
    let t = 0;
    const status = appUpdateWatcher(join(dest, 'install-source.txt'), join(dest, 'installed.json'), 180_000, () => t);
    expect(status()).toEqual({ installed: '2026-11-22 01:00', waiting: null });
    writeFileSync(join(set, 'manifest.json'), JSON.stringify({ ...manifest, version: '2026-11-22 05:00' }));
    t = 60_000;
    expect(status().waiting).toBeNull(); // not re-checked yet
    t = 200_000;
    expect(status()).toEqual({ installed: '2026-11-22 01:00', waiting: '2026-11-22 05:00' });
  });
});
