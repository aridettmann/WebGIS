// Web GIS install set -> a coworker's own folder (docs/dev/coworker-setup.md). Run (hidden) by the setup window that
// "Install or update Web GIS" (a .vbs in the synced install set) opens, and by "Start Web GIS" when the install set has
// a newer version.
//
//   node installer.mjs "<install set folder>" "<install folder>"      (WEBGIS_NO_START=1: do not start the app;
//                                                                      WEBGIS_DESKTOP_DIR / WEBGIS_START_MENU_DIR:
//                                                                      where the shortcuts go)
//
// The install set holds manifest.json (version; size and SHA-256 of every file), app.zip, node.zip, data\... and this
// file. Only files whose checksum differs from what is installed are brought in; each is copied to a temporary name,
// checked, then put in place, and recorded at once (so a run that stops half-way carries on where it stopped). A file
// still syncing (missing, short, wrong checksum) is left for next time; the app is never stopped from opening.
// Plain JavaScript, run by the install's own node.exe; nothing is installed outside the install folder apart from a
// "Web GIS" shortcut on the Desktop and in the Start menu (makeShortcuts; all run hidden, no black window) and this user's
// sign-in task that keeps Web GIS running (launch.mjs auto-start; WEBGIS_NO_AUTOSTART=1 leaves it out; "Turn auto-start
// off" in the install folder turns it off and it stays off through updates). With waitForSync (the setup window), files
// // OneDrive is still bringing to this laptop are waited for instead of being left for next time.
// Exit codes: 0 fine; 1 cannot start; 2 started, but something needs attention (message shown).
import { spawnSync } from 'node:child_process';
import { constants as cryptoConstants, createCipheriv, createHash, createPublicKey, publicEncrypt, randomBytes } from 'node:crypto';
import { hostname, userInfo } from 'node:os';
import { appendFileSync, copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const say = (line) => console.log(line);

// ---------------------------------------------------------------------------------------------------------------------
// Team activity (owner, 7 Dec 2026; app/server/src/activity.ts): when this person's install started and finished, so
// the owner can see installs that never finished. Written ENCRYPTED for the owner (the install set's activity-key.pem,
// the owner's public key) as "<team folder>\Activity\<login>.install.json"; this person's own file only. Without
// that key, or without a team folder ("Shared store" beside the install set), nothing is written there. Never stops
// an install. The times are also kept in installed.json, where the app reads them.
// ---------------------------------------------------------------------------------------------------------------------
export const ACTIVITY_KEY_FILE = 'activity-key.pem';

/** A person's file name, as the app's (people.ts personFile): the login in lower case, anything unusual replaced. */
export const activityFileName = (login, install = false) => `${String(login).toLowerCase().replace(/[^a-z0-9._-]/g, '_')}${install ? '.install' : ''}.json`;

/** Same as app/server/src/activityCrypto.ts encryptActivity (kept in step by app/server/test/activity.test.ts). */
export function encryptActivity(publicKeyPem, fileName, value) {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`webgis-activity|${fileName.toLowerCase()}`, 'utf8'));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  const wrapped = publicEncrypt({ key: publicKeyPem, padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key);
  const keyId = createHash('sha256').update(createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);
  return {
    schema: 1,
    kind: 'webgis-activity-encrypted',
    alg: 'RSA-OAEP-256+A256GCM',
    keyId,
    key: wrapped.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

/** The team's Activity folder for an install set, or null when the set is not in a team folder. */
export function activityFolderFor(src) {
  const team = resolve(src, '..');
  return existsSync(join(team, 'Shared store')) ? join(team, 'Activity') : null;
}

/**
 * Writes this person's install record (encrypted) to the team's Activity folder. Returns the path written, or null
 * (no key in the install set, no team folder, or it could not be written).
 */
export function recordInstallActivity(src, installed, { login = loginNow(), computer = hostNow(), version = null } = {}) {
  try {
    const folder = activityFolderFor(src);
    const keyPath = join(src, ACTIVITY_KEY_FILE);
    if (!folder || !login || !existsSync(keyPath)) return null;
    const pem = readFileSync(keyPath, 'utf8');
    if (!/-----BEGIN PUBLIC KEY-----/.test(pem)) return null;
    const name = activityFileName(login, true);
    const value = {
      schema: 1,
      login,
      computer,
      appVersion: version || installed.version || null,
      installStartedAt: installed.installStartedAt ?? null,
      installFinishedAt: installed.installFinishedAt ?? null,
      updatedAt: new Date().toISOString(),
    };
    mkdirSync(folder, { recursive: true });
    const path = join(folder, name);
    writeJson(path, encryptActivity(pem, name, value));
    return path;
  } catch {
    return null; // the install carries on either way
  }
}

function loginNow() {
  try {
    const u = userInfo().username;
    return u && !['unknown', 'migrated'].includes(u.toLowerCase()) ? u : null;
  } catch {
    return null;
  }
}

function hostNow() {
  try {
    return hostname() || null;
  } catch {
    return null;
  }
}
const gb = (b) => `${(b / 1e9).toLocaleString('en-AU', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} GB`;
const mb = (b) => `${Math.max(0.1, b / 1e6).toLocaleString('en-AU', { maximumFractionDigits: b < 10e6 ? 1 : 0 })} MB`;

export function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

export function writeJson(path, value) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 1) + '\n');
  renameRetry(tmp, path);
}

export function renameRetry(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (attempt >= 10 || !['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) throw error;
      const until = Date.now() + 150 * (attempt + 1);
      while (Date.now() < until) {
        // a virus scanner can hold a new file for a moment
      }
    }
  }
}

/**
 * What to bring in: files of the install set whose checksum differs from what is installed (or that are not there).
 * `present(rel)` says whether an installed file is still on disk (data files can be deleted by hand).
 */
export function planInstall(manifest, installed, present = () => true) {
  const have = installed?.files ?? {};
  const todo = [];
  let bytes = 0;
  for (const [rel, f] of Object.entries(manifest?.files ?? {})) {
    if (!f || typeof f.sha256 !== 'string') continue;
    if (rel === 'installer.mjs' || /\.(cmd|txt|vbs|ps1)$/.test(rel)) continue; // used where they are (the setup window and its starter)
    if (have[rel]?.sha256 === f.sha256 && present(rel)) continue;
    todo.push(rel);
    bytes += Number(f.size) || 0;
  }
  // The app first (it is small), map data after, smallest first so most of it is usable soon.
  const rank = (r) => (r === 'app.zip' ? 0 : r === 'node.zip' ? 1 : 2);
  todo.sort((a, b) => rank(a) - rank(b) || (manifest.files[a].size - manifest.files[b].size) || a.localeCompare(b));
  return { version: manifest?.version ?? null, todo, bytes, newer: (manifest?.version ?? '') > (installed?.version ?? '') };
}

/** Copies src to dest through `<dest>.part`, checking size and SHA-256; true when the file is in place. */
export async function copyVerified(src, dest, want, onBytes = () => {}) {
  if (!existsSync(src)) return { ok: false, why: 'not in the shared folder yet' };
  const part = `${dest}.part`;
  mkdirSync(dirname(dest), { recursive: true });
  const hash = createHash('sha256');
  let size = 0;
  try {
    const read = createReadStream(src, { highWaterMark: 8 << 20 });
    read.on('data', (chunk) => {
      hash.update(chunk);
      size += chunk.length;
      onBytes(chunk.length);
    });
    await pipeline(read, createWriteStream(part));
  } catch (error) {
    rmSync(part, { force: true });
    return { ok: false, why: `could not be read (${error?.code ?? 'error'})` };
  }
  if (size !== want.size || hash.digest('hex') !== want.sha256) {
    rmSync(part, { force: true });
    return { ok: false, why: 'still syncing (not complete yet)' };
  }
  renameRetry(part, dest);
  return { ok: true };
}

/** Whether `path` is already the file `want` describes (size, then SHA-256): a download kept from an earlier try. */
async function sameAs(path, want) {
  try {
    if (statSync(path).size !== want.size) return false;
    const hash = createHash('sha256');
    await pipeline(createReadStream(path, { highWaterMark: 8 << 20 }), hash);
    return hash.digest('hex') === want.sha256;
  } catch {
    return false;
  }
}

/**
 * app.zip / node.zip from the install set into `<dest>\downloads`, checked (size and SHA-256). A copy already there
 * and complete is used as it is: the launcher checks an update has arrived completely before it closes a running app.
 */
export async function fetchZip(src, dest, rel, want, onBytes = () => {}) {
  const local = join(dest, 'downloads', rel);
  if (await sameAs(local, want)) return { ok: true, local };
  return { ...(await copyVerified(join(src, rel), local, want, onBytes)), local };
}

/** What a usable app folder must have (what launch.mjs needs to run and to start the server). */
export const APP_PARTS = ['launch.mjs', 'installer.mjs', 'watchdog.mjs', 'geometry-hooks.mjs', 'webgis.config.json', join('app', 'server', 'src', 'main.ts')];

/**
 * Puts the unpacked `app-new` in place of `app`. The app that was there is kept as `app-old-<time>` (returned) so the
 * launcher can put it back if the new version does not start; older ones are removed (a locked one is left). If
 * `app-new` cannot be put in place (a virus scanner holding a new file, 30 Nov 2026), the old app goes straight back:
 * there is never a moment after this returns or throws with no app folder (unless putting it back failed too, which
 * the error says, and Start Web GIS.cmd then puts the newest app-old-* back).
 */
export function swapApp(dest, rename = renameRetry) {
  const app = join(dest, 'app');
  const fresh = join(dest, 'app-new');
  const missing = APP_PARTS.filter((part) => !existsSync(join(fresh, part)));
  if (missing.length) throw new Error(`app.zip is not complete (no ${missing.join(', ')})`);
  for (const name of readdirSync(dest)) {
    if (/^app-(old|failed)-\d+$/.test(name)) removeQuietly(join(dest, name));
  }
  const had = existsSync(app);
  const old = join(dest, `app-old-${Date.now()}`);
  if (had) rename(app, old);
  try {
    rename(fresh, app);
  } catch (error) {
    if (had) {
      try {
        rename(old, app);
      } catch (back) {
        throw new Error(`${error.message}; the version you had could not be put back either (${back.message}), it is in ${old}`);
      }
    }
    throw error;
  }
  return had ? old : null;
}

/** Removes a folder if it can (best effort: something may still hold a file in it; it is removed next time). */
export function removeQuietly(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
  } catch {
    // left for the next update
  }
}

function unzip(zip, into) {
  rmSync(into, { recursive: true, force: true });
  mkdirSync(into, { recursive: true });
  // tar.exe comes with Windows 10 (1803) and 11 and unpacks zip files.
  // Windows' own tar (bsdtar), by full path: another tar earlier on the PATH (Git's) cannot read zip files.
  const tar = join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe');
  const r = spawnSync(existsSync(tar) ? tar : 'tar.exe', ['-xf', zip, '-C', into], { windowsHide: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error((r.stderr || r.error?.message || 'tar failed').trim().split(/\r?\n/).slice(-2).join(' '));
}

/**
 * app.zip unpacked into app-new, ready to be swapped in. An app-new already unpacked from the same zip is used as it
 * is: the launcher unpacks an update while the app still runs, so the app is closed only for the swap.
 */
export function unpackApp(dest, zip, sha256) {
  const into = join(dest, 'app-new');
  const mark = join(into, '.unpacked-from');
  let from = '';
  try {
    from = readFileSync(mark, 'utf8').trim();
  } catch {
    // not unpacked yet
  }
  if (from === sha256 && APP_PARTS.every((part) => existsSync(join(into, part)))) return;
  unzip(zip, into);
  writeFileSync(mark, sha256);
}

/**
 * Lines for a .cmd file: when an update stopped half-way and left no app folder, the newest app-old-* (the version
 * that was there) is put back; `fail` is the label to go to when there is none.
 * NOTE: cmd.exe reads a running .cmd file by position, and an update rewrites these files while they run, so the
 * lines up to and including the node call in Start Web GIS.cmd and Keep Web GIS running.cmd must stay byte-for-byte
 * the same from version to version; add new lines only after it.
 */
export const putBackLines = (fail) => `rem An update stopped half-way and left no app folder: the version that was there before is put back.
set "PREV="
for /d %%d in ("%~dp0app-old-*") do if exist "%%d\\launch.mjs" set "PREV=%%d"
if not defined PREV goto ${fail}
rmdir /s /q "%~dp0app" 2>nul
move "%PREV%" "%~dp0app" >nul
if not exist "%~dp0app\\launch.mjs" goto ${fail}`;

function startScripts(dest) {
  // No "pause" or "echo" for a person to read: the shortcuts run this hidden (no black window, owner 3 Dec 2026), and
  // anything that goes wrong is said in a message window by launch.mjs (and kept in private\logs\launcher.log).
  const start = `@echo off
rem Web GIS: brings in an update from the team folder if there is one, starts the app (hidden) and opens the browser.
setlocal
cd /d "%~dp0"
if exist "%~dp0node-next\\node.exe" (
  rmdir /s /q "%~dp0node-old" 2>nul
  move "%~dp0node" "%~dp0node-old" >nul 2>&1 && move "%~dp0node-next" "%~dp0node" >nul
)
"%~dp0node\\node.exe" "%~dp0app\\launch.mjs" start
rem Keep every line above exactly as it is (a copy of this file that is running reads on from here after an update).
rem Run hidden from the "Web GIS" shortcuts: nothing below waits for a key.
if not exist "%~dp0app\\launch.mjs" goto putback
exit /b %errorlevel%
:putback
${putBackLines('broken')}
"%~dp0node\\node.exe" "%~dp0app\\launch.mjs" start
exit /b %errorlevel%
:broken
set "SRC="
if exist "%~dp0install-source.txt" set /p SRC=<"%~dp0install-source.txt"
if defined SRC start "" explorer.exe "%SRC%"
powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show('Web GIS is not complete on this computer, so it cannot open.' + [char]10 + [char]10 + 'Double-click Install or update Web GIS in the team folder (Install).', 'Web GIS', 'OK', 'Warning')" >nul 2>&1
exit /b 1
`;
  writeFileSync(join(dest, 'Start Web GIS.cmd'), start.replace(/\n/g, '\r\n'));
}

// ---------------------------------------------------------------------------------------------------------------------
// Shortcuts (owner, 3 Dec 2026): "an Icon will show up on the home screen ... press windows and type webGIS and it will
// come up like a normal app", and no black command-prompt window ever. Every shortcut runs its command hidden.
// ---------------------------------------------------------------------------------------------------------------------
/** The Start menu entry's name. One word, so typing "webgis" (the owner's words) finds it by its start; "web gis" relies on
 * Windows matching inside a word (check on a real Start menu). The Desktop icon stays "Web GIS" (the name it always had). */
export const START_MENU_NAME = 'WebGIS';
/** Made again when a launcher of a newer kind finds an older marker (private\shortcuts.json). */
export const SHORTCUTS_VERSION = 2;
/** Files of older versions that showed a black window; replaced by the shortcuts below. */
const OLD_CMD_FILES = ['Stop Web GIS.cmd', 'Turn auto-start off.cmd', 'Turn auto-start on.cmd'];

/**
 * How to run `args` with no window at all: wscript + run-hidden.vbs when VBScript works on this computer, else
 * `conhost --headless` (VBScript can be turned off). A .cmd file is run through cmd.exe.
 */
const vbsWorks = new Map();
export function hiddenCommand(vbsPath, args) {
  const sys = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  if (!vbsWorks.has(vbsPath)) {
    const probe = spawnSync(join(sys, 'cscript.exe'), ['//NoLogo', '//B', vbsPath], { windowsHide: true, timeout: 15000 });
    vbsWorks.set(vbsPath, probe.status === 0);
  }
  if (vbsWorks.get(vbsPath)) return { command: join(sys, 'wscript.exe'), args: ['//B', '//NoLogo', vbsPath, ...args] };
  const first = args[0].toLowerCase().endsWith('.cmd') ? [join(sys, 'cmd.exe'), '/d', '/c', ...args] : args;
  return { command: join(sys, 'conhost.exe'), args: ['--headless', ...first] };
}

const quoteArg = (a) => `"${a}"`;

/**
 * The shortcuts of an install, made or made again (same names, so never two): "Web GIS" on the Desktop and in the
 * Start menu (this user's own, no administrator rights), and in the install folder "Stop Web GIS", "Turn auto-start
 * off" and "Turn auto-start on". All show the Web GIS icon and run hidden; what they say comes in a message window.
 * WEBGIS_DESKTOP_DIR / WEBGIS_START_MENU_DIR put them elsewhere (tests; with only the first set, no Start menu entry).
 * Returns { made: [paths], failed: [lines] }.
 */
export function makeShortcuts(dest) {
  dest = resolve(dest);
  // Beside the app folder, not in it: they must work while an update swaps the app folder (and if one left none).
  for (const f of ['run-hidden.vbs', 'webgis.ico']) {
    const from = join(dest, 'app', f);
    if (existsSync(from)) {
      try {
        copyFileSync(from, join(dest, f));
      } catch {
        // in use: the copy there is fine
      }
    }
  }
  const icon = join(dest, 'webgis.ico');
  const open = hiddenCommand(join(dest, 'run-hidden.vbs'), [join(dest, 'Start Web GIS.cmd')]);
  const node = (...a) => hiddenCommand(join(dest, 'run-hidden.vbs'), [join(dest, 'node', 'node.exe'), join(dest, 'app', 'launch.mjs'), ...a]);
  const desktop = process.env.WEBGIS_DESKTOP_DIR || null;
  const startMenu = process.env.WEBGIS_START_MENU_DIR || (desktop ? '' : null);
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const link = (dir, name, run, description) =>
    `L (Join-Path ${dir} ${q(`${name}.lnk`)}) ${q(run.command)} ${q(run.args.map(quoteArg).join(' '))} ${q(description)}`;
  const ps = [
    "$ErrorActionPreference='Stop'",
    '$sh=New-Object -ComObject WScript.Shell',
    `$desk=${desktop ? q(desktop) : "[Environment]::GetFolderPath('Desktop')"}`,
    `$prog=${startMenu === null ? "[Environment]::GetFolderPath('Programs')" : q(startMenu)}`,
    `$here=${q(dest)}`,
    `function L($p,$t,$a,$d){ try { $s=$sh.CreateShortcut($p);$s.TargetPath=$t;$s.Arguments=$a;$s.WorkingDirectory=$here;$s.IconLocation=${q(`${icon},0`)};$s.Description=$d;$s.WindowStyle=7;$s.Save(); 'made|'+$p } catch { 'failed|'+$p+'|'+$_.Exception.Message } }`,
    `if ($desk -and (Test-Path -LiteralPath $desk)) { ${link('$desk', 'Web GIS', open, 'Open Web GIS (wind farm prospecting map)')} }`,
    `if ($prog) { New-Item -ItemType Directory -Force -Path $prog | Out-Null; ${link('$prog', START_MENU_NAME, open, 'Open Web GIS (wind farm prospecting map, webgis)')} }`,
    link('$here', 'Stop Web GIS', node('stop', '--window'), 'Stop Web GIS (until you open it again or restart the computer)'),
    link('$here', 'Turn auto-start off', node('auto-start', 'off', '--window'), 'Web GIS no longer starts by itself at sign-in'),
    link('$here', 'Turn auto-start on', node('auto-start', 'on', '--window'), 'Web GIS starts by itself at sign-in (the normal setting)'),
  ].join('\n');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const lines = String(r.stdout || '').split(/\r?\n/).filter(Boolean);
  const made = lines.filter((l) => l.startsWith('made|')).map((l) => l.slice(5));
  const failed = lines.filter((l) => l.startsWith('failed|')).map((l) => l.slice(7));
  if (r.status !== 0 && !lines.length) failed.push(`PowerShell could not make shortcuts: ${String(r.stderr || r.error?.message || r.status).trim().split(/\r?\n/)[0]}`);
  // The older black-window files go once their shortcuts are there.
  for (const f of OLD_CMD_FILES) {
    if (made.some((m) => m.endsWith(`${f.replace(/\.cmd$/, '')}.lnk`))) rmSync(join(dest, f), { force: true });
  }
  // An older installer copied every file of the set that was not .cmd/.txt: the setup files do not belong here.
  for (const f of ['Install or update Web GIS.vbs', 'setup-window.ps1']) rmSync(join(dest, f), { force: true });
  const deskLink = made.find((m) => /[\\/]Web GIS\.lnk$/.test(m) && dirname(m) !== dest);
  if (deskLink) rmSync(join(dirname(deskLink), 'Web GIS.cmd'), { force: true }); // an older fallback
  if (!made.length && desktop !== '' && process.platform === 'win32') {
    // No shortcuts at all here (PowerShell blocked): the older Desktop file, so Web GIS can still be opened.
    const where = desktop || join(process.env.USERPROFILE || dest, 'Desktop');
    if (existsSync(where)) {
      writeFileSync(join(where, 'Web GIS.cmd'), `@echo off\r\ncall "${join(dest, 'Start Web GIS.cmd')}"\r\n`);
      made.push(join(where, 'Web GIS.cmd'));
    }
  }
  if (made.length) {
    mkdirSync(join(dest, 'private'), { recursive: true });
    writeJson(join(dest, 'private', 'shortcuts.json'), { version: SHORTCUTS_VERSION, made, at: new Date().toISOString() });
  }
  return { made, failed };
}

/** Whether this install's shortcuts are of the current kind (else launch.mjs makes them again when Web GIS opens). */
export function shortcutsCurrent(dest) {
  const mark = readJson(join(dest, 'private', 'shortcuts.json'));
  return Boolean(mark && mark.version >= SHORTCUTS_VERSION && (mark.made ?? []).every((p) => existsSync(p)));
}

/**
 * Installs or updates. Returns { code, version, previousApp } (code as the exit codes above). `start`: start the app at
 * the end. `keepPrevious` (the launcher): the app folder that was replaced is kept (previousApp) so it can be put back
 * if the new version does not start; otherwise it is removed.
 */
export async function runInstall({
  src,
  dest,
  start = true,
  log = say,
  keepPrevious = false,
  waitForSync = false,
  retryMs = 15_000,
  stallMs = 45 * 60_000,
  progress = () => {},
}) {
  let previousApp = null;
  src = resolve(src);
  dest = resolve(dest);
  mkdirSync(dest, { recursive: true });
  log(`Web GIS goes in your own folder: ${dest}`);
  log('(Nothing outside that folder changes, apart from "Web GIS" on the Desktop and in the Start menu, and a sign-in');
  log(' task for you that starts Web GIS and keeps it running.)');
  let manifest = null;
  const manifestBy = Date.now() + (waitForSync ? stallMs : 30_000);
  for (let i = 0; !manifest; i++) {
    manifest = readJson(join(src, 'manifest.json'));
    if (manifest || Date.now() > manifestBy) break;
    if (i === 0) log('Waiting for the install set to finish syncing (manifest.json) ...');
    progress({ phase: 'waiting', done: 0, total: 0 });
    await new Promise((r) => setTimeout(r, Math.min(5000, retryMs)));
  }
  const installedPath = join(dest, 'installed.json');
  const installed = readJson(installedPath) ?? { version: '', files: {} };
  // Team activity: the first time an install starts is kept (an install that never finishes still shows). An install
  // made before this was recorded (it has a version already) gets only its finish time, at its next update.
  if (!installed.installFinishedAt && !installed.version) {
    installed.installStartedAt ??= new Date().toISOString();
    try {
      writeJson(installedPath, installed);
    } catch {
      // recorded next time
    }
    recordInstallActivity(src, installed, { version: manifest?.version ?? null });
  }
  let attention = false;
  /** Brings one file of the set in; null when it is in place, else why not (still syncing, busy, ...). */
  const bringIn = async (rel, want) => {
    if (rel === 'app.zip' || rel === 'node.zip') {
      const got = await fetchZip(src, dest, rel, want, tick);
      if (!got.ok) return got.why;
      try {
        if (rel === 'app.zip') {
          unpackApp(dest, got.local, want.sha256);
          const old = swapApp(dest); // the app you had stays in place if this fails
          if (old && keepPrevious) previousApp = old;
          else if (old) removeQuietly(old);
        } else if (existsSync(join(dest, 'node', 'node.exe')) && !installed.files['node.zip']) {
          // First install: the setup window has just unpacked this same node.zip into node\.
        } else if (existsSync(join(dest, 'node', 'node.exe'))) {
          // node.exe is running this: the new one is put in place by Start Web GIS next time.
          unzip(got.local, join(dest, 'node-next'));
        } else {
          unzip(got.local, join(dest, 'node'));
        }
      } catch (error) {
        return `could not be unpacked (${error.message})`;
      }
      return null;
    }
    const got = await copyVerified(join(src, rel), join(dest, rel), want, tick);
    return got.ok ? null : got.why;
  };
  let tick = () => {};
  if (!manifest) {
    log('The install set in the team folder is still syncing (manifest.json cannot be read yet). Try again in a few minutes.');
    if (!existsSync(join(dest, 'app', 'launch.mjs'))) return { code: 1, version: installed.version, previousApp };
    attention = true;
  } else {
    const plan = planInstall(manifest, installed, (rel) => rel.endsWith('.zip') || existsSync(join(dest, rel)));
    if (plan.todo.length) {
      log(`${installed.version ? 'Updating' : 'Installing'} Web GIS ${manifest.version}: ${plan.todo.length} file${plan.todo.length === 1 ? '' : 's'}, ${plan.bytes >= 1e9 ? gb(plan.bytes) : mb(plan.bytes)}.`);
      if (plan.bytes > 1e9) log('This takes a while (OneDrive may first download files kept online-only). You can leave it running; if it stops, double-click again and it carries on.');
    }
    // Progress: bytes of the files brought in, plus how far the file being copied is.
    let doneBytes = 0;
    let current = 0;
    let last = 0;
    tick = (n) => {
      current += n;
      if (Date.now() - last > 5000) {
        last = Date.now();
        log(`  copied ${gb(doneBytes + current)} of ${gb(plan.bytes)}`);
      }
      progress({ phase: 'copying', done: doneBytes + current, total: plan.bytes });
    };
    let pending = plan.todo;
    let waiting = [];
    let lastArrival = Date.now();
    let said = -1;
    for (;;) {
      waiting = [];
      for (const rel of pending) {
        const want = manifest.files[rel];
        current = 0;
        const why = await bringIn(rel, want);
        if (why) {
          waiting.push({ rel, why });
          continue;
        }
        doneBytes += Number(want.size) || 0;
        lastArrival = Date.now();
        installed.files[rel] = { size: want.size, sha256: want.sha256 };
        writeJson(installedPath, installed); // recorded at once: a stopped run carries on from here
      }
      current = 0;
      // Setting up from a team folder that OneDrive is still bringing to this laptop: wait for the rest instead of
      // stopping (as long as files keep arriving; a folder that stops syncing is left as before).
      if (!waiting.length || !waitForSync || Date.now() - lastArrival > stallMs) break;
      if (waiting.length !== said) {
        said = waiting.length;
        log(`Waiting for OneDrive to bring ${waiting.length} more file${waiting.length === 1 ? '' : 's'} to this laptop (${gb(plan.bytes - doneBytes)} to go) ...`);
      }
      progress({ phase: 'waiting', done: doneBytes, total: plan.bytes, waiting: waiting.length });
      await new Promise((r) => setTimeout(r, retryMs));
      pending = waiting.map((w) => w.rel);
    }
    progress({ phase: 'copied', done: doneBytes, total: plan.bytes, waiting: waiting.length });
    if (waiting.length) {
      attention = true;
      log(`${waiting.length} file${waiting.length === 1 ? '' : 's'} could not be brought in yet (still arriving in the team folder, or busy), so ${waiting.length === 1 ? 'it was' : 'they were'} left for next time:`);
      for (const w of waiting.slice(0, 8)) log(`  ${w.rel}: ${w.why}`);
      log('The app starts with what is here. Double-click "Install or update Web GIS" again later to finish.');
    } else {
      const firstFinish = !installed.installFinishedAt;
      const newVersion = installed.version !== manifest.version;
      installed.version = manifest.version;
      installed.app = manifest.app;
      installed.installFinishedAt ??= new Date().toISOString();
      writeJson(installedPath, installed);
      if (firstFinish || newVersion) recordInstallActivity(src, installed);
      log(plan.todo.length ? `Web GIS ${manifest.version} is installed.` : `Web GIS is up to date (${manifest.version}).`);
    }
  }
  if (!existsSync(join(dest, 'app', 'launch.mjs'))) {
    log('The app itself (app.zip) is not installed yet, so Web GIS cannot start. Try again when the team folder has finished syncing.');
    return { code: 1, version: installed.version, previousApp };
  }
  // Settings worked out from where the install set is: no typing.
  writeFileSync(join(dest, 'install-source.txt'), src + '\r\n');
  const shared = resolve(src, '..', 'Shared store');
  if (existsSync(shared)) writeFileSync(join(dest, 'shared-folder.txt'), shared + '\r\n');
  else if (!existsSync(join(dest, 'shared-folder.txt'))) {
    attention = true;
    log(`The team folder has no "Shared store" folder next to the install set (${shared}), so the app shows no team AOIs yet.`);
  }
  startScripts(dest);
  if (process.platform === 'win32') {
    try {
      const sc = makeShortcuts(dest);
      if (sc.made.length) log(`Shortcuts: "Web GIS" on the Desktop and in the Start menu (press the Windows key and type webgis).`);
      for (const f of sc.failed) log(`A shortcut could not be made: ${f}`);
    } catch (error) {
      log(`The shortcuts could not be made (${error?.message ?? error}); use "Start Web GIS" in ${dest}.`);
    }
  }
  // The sign-in task that keeps Web GIS running, made (or replaced) by this version's launcher; it stays off if the
  // coworker turned it off ("Turn auto-start off").
  if (process.env.WEBGIS_NO_AUTOSTART !== '1' && process.platform === 'win32' && existsSync(join(dest, 'node', 'node.exe'))) {
    const a = spawnSync(join(dest, 'node', 'node.exe'), [join(dest, 'app', 'launch.mjs'), 'auto-start', 'ensure'], { cwd: dest, encoding: 'utf8', windowsHide: true, timeout: 120000 });
    for (const line of String(a.stdout || '').split(/\r?\n/).filter(Boolean)) log(line);
    if (a.status !== 0) log('Web GIS could not be set to start by itself; open it from the Desktop as before.');
  }
  if (!start) return { code: attention ? 2 : 0, version: installed.version, previousApp };
  const r = spawnSync(join(dest, 'node', 'node.exe'), [join(dest, 'app', 'launch.mjs'), 'start', '--no-update'], { stdio: 'inherit', windowsHide: true });
  return { code: attention && r.status === 0 ? 2 : (r.status ?? 1), version: installed.version, previousApp };
}

// Run directly: node installer.mjs "<install set>" "<install folder>"
// Run by the setup window (setup-window.ps1, hidden) with WEBGIS_WAIT_FOR_SYNC=1 (wait for files OneDrive is still
// bringing in) and WEBGIS_STATUS_FILE (where the window reads how far it is: { lines, phase, done, total, waiting,
// finished, code }). What it says also goes to <install folder>\private\logs\launcher.log.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [srcArg, destArg] = process.argv.slice(2);
  if (!srcArg || !destArg) {
    say('Use: node installer.mjs "<install set folder>" "<install folder>"');
    process.exit(1);
  }
  const statusFile = process.env.WEBGIS_STATUS_FILE || null;
  const logFile = join(resolve(destArg), 'private', 'logs', 'launcher.log');
  const status = { lines: [], phase: 'starting', done: 0, total: 0, waiting: 0, finished: false, code: null };
  let wrote = 0;
  const writeStatus = (force = false) => {
    if (!statusFile || (!force && Date.now() - wrote < 500)) return;
    wrote = Date.now();
    try {
      mkdirSync(dirname(statusFile), { recursive: true });
      writeJson(statusFile, status);
    } catch {
      // the window shows the last status it could read
    }
  };
  const log = (line) => {
    say(line);
    status.lines = [...status.lines, String(line)].slice(-40);
    try {
      mkdirSync(dirname(logFile), { recursive: true });
      appendFileSync(logFile, `${new Date().toISOString()} [install] ${line}\n`);
    } catch {
      // a log that cannot be written never stops the install
    }
    writeStatus(true);
  };
  const progress = (p) => {
    Object.assign(status, p);
    writeStatus();
  };
  const finish = (code) => {
    Object.assign(status, { finished: true, code });
    writeStatus(true);
    process.exit(code);
  };
  try {
    const { code } = await runInstall({
      src: srcArg,
      dest: destArg,
      start: process.env.WEBGIS_NO_START !== '1',
      log,
      progress,
      waitForSync: process.env.WEBGIS_WAIT_FOR_SYNC === '1',
      ...(Number(process.env.WEBGIS_SYNC_RETRY_MS) ? { retryMs: Number(process.env.WEBGIS_SYNC_RETRY_MS) } : {}),
      ...(Number(process.env.WEBGIS_SYNC_STALL_MS) ? { stallMs: Number(process.env.WEBGIS_SYNC_STALL_MS) } : {}),
    });
    finish(code);
  } catch (error) {
    log(`The installation stopped: ${error?.message ?? error}. Double-click "Install or update Web GIS" again to carry on.`);
    finish(1);
  }
}
