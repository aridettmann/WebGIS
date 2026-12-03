// A coworker's install while an update arrives (tools/coworker/launch.mjs, installer.mjs; docs/dev/coworker-setup.md).
// 30 Nov 2026: a coworker clicked the Desktop shortcut minutes after a publish and the map did not come back. These
// run the real launcher on a fake install (temporary folders, a tiny stand-in server on a free port; no browser, no
// message window, no sign-in task, no Desktop shortcut outside the temporary folder): an update still arriving does
// not close the running app; a complete one goes in; a new version that does not start is replaced by the one before;
// a swap that cannot finish puts the old app straight back; Start Web GIS.cmd puts the previous app back when an update
// left none.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeShortcuts, runInstall, shortcutsCurrent, START_MENU_NAME, swapApp, type InstallManifest } from '../../../tools/coworker/installer.mjs';

const tools = resolve(import.meta.dirname, '../../../tools/coworker');
const tar = join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe');
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const put = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

/** A stand-in for the server: answers /api/health with its version; `broken` exits at once instead. */
const serverSource = (version: string, broken = false): string =>
  broken
    ? `console.error('v${version}: cannot start (test)'); process.exit(3);\n`
    : `import { createServer } from 'node:http';
createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ ok: true, version: '${version}', sharedFolder: { from: 'file' } }));
}).listen(Number(process.env.WEBGIS_PORT), '127.0.0.1');
`;

const freePort = (): Promise<number> =>
  new Promise((done) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });

/** app.zip of a fake version: the real launcher, installer and watchdog, a stand-in server. */
function appZip(dir: string, out: string, version: string, broken = false): void {
  rmSync(dir, { recursive: true, force: true });
  for (const f of ['launch.mjs', 'installer.mjs', 'watchdog.mjs', 'run-hidden.vbs']) {
    mkdirSync(dir, { recursive: true });
    copyFileSync(join(tools, f), join(dir, f));
  }
  put(join(dir, 'geometry-hooks.mjs'), '// no hooks needed by the stand-in server\n');
  put(join(dir, 'webgis.config.json'), '{ "port": 1 }\n');
  put(join(dir, 'app', 'server', 'src', 'main.ts'), serverSource(version, broken));
  const r = spawnSync(tar, ['-a', '-cf', out, '-C', dir, '.'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`tar could not make the zip: ${r.stderr}`);
}

const running: { root: string; port: number }[] = [];

async function fakeInstall() {
  const base = mkdtempSync(join(tmpdir(), 'webgis-launch-'));
  const set = join(base, 'team', 'Install');
  const root = join(base, 'WebGIS');
  const desktop = join(base, 'Desktop');
  mkdirSync(set, { recursive: true });
  mkdirSync(join(base, 'team', 'Shared store'), { recursive: true });
  mkdirSync(desktop, { recursive: true });
  const port = await freePort();
  const publish = (version: string, opts: { broken?: boolean; truncate?: boolean } = {}) => {
    const zip = join(set, 'app.zip');
    appZip(join(base, `src-${version.replace(/\W/g, '')}`), zip, version, opts.broken);
    const bytes = readFileSync(zip);
    const manifest: InstallManifest = { version, files: { 'app.zip': { size: bytes.length, sha256: sha(bytes) } } };
    if (opts.truncate) writeFileSync(zip, bytes.subarray(0, Math.floor(bytes.length / 3))); // still syncing
    writeFileSync(join(set, 'manifest.json'), JSON.stringify(manifest));
  };
  const env = {
    ...process.env,
    WEBGIS_PORT: String(port),
    WEBGIS_NO_BROWSER: '1',
    WEBGIS_NO_AUTOSTART: '1',
    WEBGIS_NO_MESSAGE: '1',
    WEBGIS_DESKTOP_DIR: desktop,
  };
  const launch = (...args: string[]) => {
    const r = spawnSync(process.execPath, [join(root, 'app', 'launch.mjs'), ...args], { cwd: root, env, encoding: 'utf8', timeout: 120_000 });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  // A new connection each time (a kept-alive one would still point at a server the launcher has replaced).
  const health = (): Promise<{ version?: string } | null> =>
    new Promise((done) => {
      const req = get({ host: '127.0.0.1', port, path: '/api/health', agent: false, timeout: 2000 }, (res) => {
        let body = '';
        res.on('data', (d) => (body += d));
        res.on('end', () => done(JSON.parse(body) as { version?: string }));
      });
      req.on('error', () => done(null));
      req.on('timeout', () => req.destroy());
    });
  const installed = () => JSON.parse(readFileSync(join(root, 'installed.json'), 'utf8')) as { version: string };
  const serverPid = () => readFileSync(join(root, 'private', 'server.pid'), 'utf8').trim();
  // Installed from the team folder as a coworker does (node.exe beside it, for the .cmd files).
  publish('2026-11-30 11:00');
  process.env.WEBGIS_DESKTOP_DIR = desktop;
  process.env.WEBGIS_NO_AUTOSTART = '1';
  const first = await runInstall({ src: set, dest: root, start: false, log: () => undefined });
  expect(first.code).toBe(0);
  mkdirSync(join(root, 'node'), { recursive: true });
  try {
    linkSync(process.execPath, join(root, 'node', 'node.exe'));
  } catch {
    copyFileSync(process.execPath, join(root, 'node', 'node.exe'));
  }
  running.push({ root, port });
  return { base, set, root, port, env, publish, launch, health, installed, serverPid };
}

afterEach(() => {
  // Stop every stand-in server a test started.
  for (const { root } of running.splice(0)) {
    try {
      process.kill(Number(readFileSync(join(root, 'private', 'server.pid'), 'utf8').trim()));
    } catch {
      // not running
    }
  }
});

describe('swapping the app folder', () => {
  const folders = () => {
    const dest = mkdtempSync(join(tmpdir(), 'webgis-swap-'));
    for (const [dir, v] of [['app', 'old'], ['app-new', 'new']] as const) {
      for (const f of ['launch.mjs', 'installer.mjs', 'watchdog.mjs', 'geometry-hooks.mjs', 'webgis.config.json']) put(join(dest, dir, f), v);
      put(join(dest, dir, 'app', 'server', 'src', 'main.ts'), v);
    }
    return dest;
  };

  it('keeps the app that was there (for putting back) and removes older leftovers', () => {
    const dest = folders();
    put(join(dest, 'app-old-1', 'launch.mjs'), 'older');
    const old = swapApp(dest);
    expect(readFileSync(join(dest, 'app', 'launch.mjs'), 'utf8')).toBe('new');
    expect(old && readFileSync(join(old, 'launch.mjs'), 'utf8')).toBe('old');
    expect(existsSync(join(dest, 'app-old-1'))).toBe(false);
  });

  it('puts the old app straight back when the new one cannot be put in place (a file held by a scanner)', () => {
    const dest = folders();
    const rename = (from: string, to: string) => {
      if (from.endsWith('app-new')) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
      renameSync(from, to);
    };
    expect(() => swapApp(dest, rename)).toThrow(/EPERM/);
    expect(readFileSync(join(dest, 'app', 'launch.mjs'), 'utf8')).toBe('old');
    expect(readdirSync(dest).filter((n) => n.startsWith('app-old-'))).toEqual([]);
  });

  it('never swaps in an app that is not complete', () => {
    const dest = folders();
    rmSync(join(dest, 'app-new', 'app'), { recursive: true });
    expect(() => swapApp(dest)).toThrow(/not complete/);
    expect(readFileSync(join(dest, 'app', 'launch.mjs'), 'utf8')).toBe('old');
  });
});

describe.runIf(process.platform === 'win32')('opening Web GIS while an update arrives', { timeout: 180_000 }, () => {
  it('an update still arriving does not close the running app; once complete it goes in', async () => {
    const w = await fakeInstall();
    expect(w.launch('start').code).toBe(0);
    expect((await w.health())?.version).toBe('2026-11-30 11:00');
    const pid = w.serverPid();
    w.publish('2026-11-30 16:24', { truncate: true });
    const r = w.launch('start');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/still arriving in the team folder/);
    expect(w.serverPid()).toBe(pid); // not closed
    expect((await w.health())?.version).toBe('2026-11-30 11:00');
    w.publish('2026-11-30 16:24');
    const done = w.launch('start');
    expect(done.code).toBe(0);
    expect(done.out).toMatch(/closing Web GIS for a moment/);
    expect((await w.health())?.version).toBe('2026-11-30 16:24');
    expect(w.installed().version).toBe('2026-11-30 16:24');
    expect(readdirSync(w.root).filter((n) => /^app-(old|new|failed)/.test(n))).toEqual([]);
    expect(readFileSync(join(w.root, 'private', 'logs', 'launcher.log'), 'utf8')).toMatch(/\[start\] An update is ready/);
  });

  it('a new version that does not start is replaced by the version that was there, and not tried again from the Desktop', async () => {
    const w = await fakeInstall();
    expect(w.launch('start').code).toBe(0);
    w.publish('2026-11-30 16:24', { broken: true });
    const r = w.launch('start');
    expect(r.out).toMatch(/did not start on this computer, so the version you had is put back/);
    expect(r.code).toBe(0);
    expect((await w.health())?.version).toBe('2026-11-30 11:00');
    expect(w.installed().version).toBe('2026-11-30 11:00');
    expect(existsSync(join(w.root, 'private', 'update-failed.json'))).toBe(true);
    expect(readFileSync(join(w.root, 'app', 'app', 'server', 'src', 'main.ts'), 'utf8')).toMatch(/createServer/);
    // From the Desktop again: the app stays open, the broken update is not brought in again.
    const again = w.launch('start');
    expect(again.code).toBe(0);
    expect(again.out).not.toMatch(/closing Web GIS|bringing it in/);
    expect(again.out).toMatch(/did not start on this computer/);
    // A different update in the team folder is tried.
    w.publish('2026-11-30 17:00');
    expect(w.launch('start').code).toBe(0);
    expect((await w.health())?.version).toBe('2026-11-30 17:00');
    expect(existsSync(join(w.root, 'private', 'update-failed.json'))).toBe(false);
  });

  it('Start Web GIS.cmd puts the previous app back when an update left no app folder', async () => {
    const w = await fakeInstall();
    renameSync(join(w.root, 'app'), join(w.root, 'app-old-1796017100843')); // what an interrupted swap left
    put(join(w.root, 'app-new', 'launch.mjs'), '// half unpacked');
    const r = spawnSync('cmd.exe', ['/d', '/c', join(w.root, 'Start Web GIS.cmd')], { cwd: w.root, env: w.env, encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] });
    expect(`${r.stdout}${r.stderr}`).toMatch(/Web GIS is running/);
    expect(existsSync(join(w.root, 'app', 'launch.mjs'))).toBe(true);
    expect((await w.health())?.version).toBe('2026-11-30 11:00');
  });
});


// 3 Dec 2026 (owner): one setup link, then one double-click; no black command window ever; "Web GIS" in the Start menu
// and on the Desktop with its own icon. The setup window runs the installer with waitForSync, so files OneDrive is still
// bringing to the laptop are waited for instead of being left for next time.
describe('setting up while OneDrive is still syncing', { timeout: 60_000 }, () => {
  const teamSet = () => {
    const base = mkdtempSync(join(tmpdir(), 'webgis-sync-'));
    const set = join(base, 'team', 'Install');
    const dest = join(base, 'WebGIS');
    mkdirSync(join(base, 'team', 'Shared store'), { recursive: true });
    mkdirSync(join(base, 'Desktop'), { recursive: true });
    mkdirSync(set, { recursive: true });
    appZip(join(base, 'src'), join(set, 'app.zip'), '2026-12-03 10:00');
    const zip = readFileSync(join(set, 'app.zip'));
    const tile = Buffer.from('roads v1');
    const manifest: InstallManifest = {
      version: '2026-12-03 10:00',
      files: {
        'app.zip': { size: zip.length, sha256: sha(zip) },
        'data/tiles/roads.pmtiles': { size: tile.length, sha256: sha(tile) },
        'Install or update Web GIS.vbs': { size: 1, sha256: 'v' },
        'setup-window.ps1': { size: 1, sha256: 'p' },
      },
    };
    writeFileSync(join(set, 'manifest.json'), JSON.stringify(manifest));
    process.env.WEBGIS_DESKTOP_DIR = join(base, 'Desktop');
    process.env.WEBGIS_NO_AUTOSTART = '1';
    delete process.env.WEBGIS_START_MENU_DIR;
    return { base, set, dest, tile };
  };

  it('waits for a file that has not arrived yet, then finishes (and never copies the setup files)', async () => {
    const { set, dest, tile } = teamSet();
    const phases = new Set<string>();
    const lines: string[] = [];
    setTimeout(() => put(join(set, 'data', 'tiles', 'roads.pmtiles'), tile.toString()), 600); // OneDrive brings it later
    const r = await runInstall({ src: set, dest, start: false, log: (l) => lines.push(l), waitForSync: true, retryMs: 150, stallMs: 20_000, progress: (p) => phases.add(p.phase) });
    expect(r.code).toBe(0);
    expect(lines.join('\n')).toMatch(/Waiting for OneDrive to bring 1 more file/);
    expect(phases.has('waiting')).toBe(true);
    expect(readFileSync(join(dest, 'data', 'tiles', 'roads.pmtiles'), 'utf8')).toBe('roads v1');
    expect(existsSync(join(dest, 'Install or update Web GIS.vbs'))).toBe(false);
    expect(existsSync(join(dest, 'setup-window.ps1'))).toBe(false);
  });

  it('gives up when nothing arrives for a long time, and says what is missing', async () => {
    const { set, dest } = teamSet();
    const lines: string[] = [];
    const r = await runInstall({ src: set, dest, start: false, log: (l) => lines.push(l), waitForSync: true, retryMs: 100, stallMs: 400 });
    expect(r.code).toBe(2);
    expect(lines.join('\n')).toMatch(/data\/tiles\/roads\.pmtiles: not in the shared folder yet/);
  });

  it('Start Web GIS.cmd never waits for a key (it runs hidden) and keeps its first lines as they were', async () => {
    const { set, dest } = teamSet();
    put(join(set, 'data', 'tiles', 'roads.pmtiles'), 'roads v1');
    await runInstall({ src: set, dest, start: false, log: () => undefined });
    const cmd = readFileSync(join(dest, 'Start Web GIS.cmd'), 'utf8');
    expect(cmd).not.toMatch(/^\s*(pause|timeout)\b/im);
    // A running copy of an older version reads on by position: everything up to the node call must not change.
    const head = cmd.slice(0, cmd.indexOf('launch.mjs" start\r\n') + 'launch.mjs" start\r\n'.length);
    expect(head).toBe(
      [
        '@echo off',
        'rem Web GIS: brings in an update from the team folder if there is one, starts the app (hidden) and opens the browser.',
        'setlocal',
        'cd /d "%~dp0"',
        'if exist "%~dp0node-next\\node.exe" (',
        '  rmdir /s /q "%~dp0node-old" 2>nul',
        '  move "%~dp0node" "%~dp0node-old" >nul 2>&1 && move "%~dp0node-next" "%~dp0node" >nul',
        ')',
        '"%~dp0node\\node.exe" "%~dp0app\\launch.mjs" start',
        '',
      ].join('\r\n'),
    );
  });
});

describe.runIf(process.platform === 'win32')('shortcuts: Desktop, Start menu and the install folder', { timeout: 120_000 }, () => {
  /** What a .lnk file points at (read by Windows itself). */
  const readLink = (lnk: string) => {
    const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$s=(New-Object -ComObject WScript.Shell).CreateShortcut(${q(lnk)}); $s.TargetPath; $s.Arguments; $s.IconLocation`], { encoding: 'utf8' });
    const [target, args, icon] = r.stdout.split(/\r?\n/);
    return { target: target ?? '', args: args ?? '', icon: icon ?? '' };
  };

  it('makes them hidden, with the icon, removes the old black-window files, and never makes two', async () => {
    const base = mkdtempSync(join(tmpdir(), 'webgis-links-'));
    const set = join(base, 'team', 'Install');
    const dest = join(base, 'WebGIS');
    const desktop = join(base, 'Desktop');
    const startMenu = join(base, 'Start Menu', 'Programs');
    mkdirSync(join(base, 'team', 'Shared store'), { recursive: true });
    mkdirSync(desktop, { recursive: true });
    mkdirSync(set, { recursive: true });
    appZip(join(base, 'src'), join(set, 'app.zip'), '2026-12-03 10:00');
    copyFileSync(resolve(tools, 'icon', 'webgis.ico'), join(set, 'webgis.ico'));
    const zip = readFileSync(join(set, 'app.zip'));
    const ico = readFileSync(join(set, 'webgis.ico'));
    writeFileSync(join(set, 'manifest.json'), JSON.stringify({ version: '2026-12-03 10:00', files: { 'app.zip': { size: zip.length, sha256: sha(zip) }, 'webgis.ico': { size: ico.length, sha256: sha(ico) } } }));
    // What an older version left: black-window .cmd files.
    for (const f of ['Stop Web GIS.cmd', 'Turn auto-start off.cmd', 'Turn auto-start on.cmd']) put(join(dest, f), '@echo off\r\npause\r\n');
    put(join(desktop, 'Web GIS.cmd'), '@echo off\r\n');
    process.env.WEBGIS_DESKTOP_DIR = desktop;
    process.env.WEBGIS_START_MENU_DIR = startMenu;
    process.env.WEBGIS_NO_AUTOSTART = '1';
    try {
      const lines: string[] = [];
      const r = await runInstall({ src: set, dest, start: false, log: (l) => lines.push(l) });
      expect(r.code).toBe(0);
      expect(lines.join('\n')).toMatch(/type webgis/);
      const made = [join(desktop, 'Web GIS.lnk'), join(startMenu, `${START_MENU_NAME}.lnk`), join(dest, 'Stop Web GIS.lnk'), join(dest, 'Turn auto-start off.lnk'), join(dest, 'Turn auto-start on.lnk')];
      for (const lnk of made) expect(existsSync(lnk), lnk).toBe(true);
      for (const f of ['Stop Web GIS.cmd', 'Turn auto-start off.cmd', 'Turn auto-start on.cmd']) expect(existsSync(join(dest, f)), f).toBe(false);
      expect(existsSync(join(desktop, 'Web GIS.cmd'))).toBe(false);
      expect(existsSync(join(dest, 'run-hidden.vbs'))).toBe(true);
      const open = readLink(join(desktop, 'Web GIS.lnk'));
      expect(open.target).toMatch(/\\(wscript|conhost)\.exe$/i); // hidden: no console program as the target
      expect(open.args).toContain(join(dest, 'Start Web GIS.cmd'));
      expect(open.icon.toLowerCase()).toBe(`${join(dest, 'webgis.ico')},0`.toLowerCase());
      const stop = readLink(join(dest, 'Stop Web GIS.lnk'));
      expect(stop.args).toMatch(/launch\.mjs" "stop" "--window"/);
      expect(shortcutsCurrent(dest)).toBe(true);
      // Again (an update): the same files, no second copy.
      makeShortcuts(dest);
      expect(readdirSync(desktop).filter((n) => n.startsWith('Web GIS'))).toEqual(['Web GIS.lnk']);
      expect(readdirSync(startMenu)).toEqual([`${START_MENU_NAME}.lnk`]);
      // One deleted by hand: no longer current, so the next start makes it again.
      rmSync(join(desktop, 'Web GIS.lnk'));
      expect(shortcutsCurrent(dest)).toBe(false);
    } finally {
      delete process.env.WEBGIS_START_MENU_DIR;
    }
  });
});
