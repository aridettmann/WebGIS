// A coworker's install of the app (docs/dev/coworker-setup.md): starts, stops and opens the local server for
// "Start Web GIS.cmd" and "Stop Web GIS.cmd". Lives in the install's app folder; every path is worked out from where
// this file is, so the install works wherever it is (a path with spaces included). Before starting, a newer version in
// the team's install set (install-source.txt) is brought in by installer.mjs. Plain JavaScript, run by the install's
// own node.exe.
//
//   node app/launch.mjs start      bring in a newer version, start the server hidden (if it is not running), wait until
//                                  it answers, open the browser (--no-update: skip the update check)
//                                  already running with an update waiting: stops, brings it in and starts again
//   node app/launch.mjs update     the same for "Update now" in the app: no browser is opened (the page reloads itself)
//   node app/launch.mjs stop       stop the server this copy started; the keep-running watchdog is paused until Web GIS
//                                  is opened again or the computer restarts
//   node app/launch.mjs status     say whether it is running
//   node app/launch.mjs keep-running        the watchdog (watchdog.mjs), run hidden at sign-in by the Task Scheduler
//                                  task "Web GIS (keep running) - installed copy"; starts the server and brings it back
//                                  if it stops (log: private\logs\watchdog.log); never opens a browser
//   node app/launch.mjs auto-start off|on|ensure|status    turn that off (remembered: private\auto-start-off) or on;
//                                  ensure = make or replace the task unless it was turned off (the installer runs it)
// Updates never leave the coworker with nothing (30 Nov 2026: a coworker clicked the Desktop shortcut minutes after a
// publish and the map did not come back): from the Desktop a running app is only closed once the update has arrived
// completely (checked against the manifest); if the new app folder cannot be put in place the old one goes straight
// back; a new version that does not start is replaced by the version that was there, and that update is not tried
// again from the Desktop until the team folder has a different one. When Web GIS cannot be opened a message window says
// so (the start window itself is minimised). What this says is also kept in private\logs\launcher.log.
// No black window (owner, 3 Dec 2026): the "Web GIS" shortcuts run "Start Web GIS.cmd" hidden; the app opens in its own
// Edge app window (msedge --app, its own taskbar button; the default browser if Edge is missing), first on a "Starting
// Web GIS" page (app\starting.html) when it has to be started; problems, and the answers of "Stop Web GIS" and the
// auto-start shortcuts (--window), come in a message window. A start also makes the shortcuts again when they are of an
// older kind or missing (installer.mjs makeShortcuts).
// Environment (for testing): WEBGIS_PORT another port; WEBGIS_NO_BROWSER=1 do not open the browser;
// WEBGIS_BROWSER=default the default browser instead of an Edge app window;
// WEBGIS_NO_AUTOSTART=1 do not make the sign-in task; WEBGIS_TASK_NAME another task name; WEBGIS_NO_MESSAGE=1 no
// message window.
// Exit codes: 0 fine; 1 something went wrong (the message says what); 2 running, but on a private folder (no shared AOIs).
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fetchZip, makeShortcuts, planInstall, putBackLines, readJson, removeQuietly, renameRetry, runInstall, shortcutsCurrent, unpackApp, writeJson } from './installer.mjs';
import { askWatchdog, isWebGisServer, keepRunning, makeLog, pause, registerSignIn, removeSignIn, runSignInNow, signInItem, unpause } from './watchdog.mjs';

const appDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(appDir, '..');
const configPath = join(appDir, 'webgis.config.json');
const privateDir = join(root, 'private');
const pidFile = join(privateDir, 'server.pid');
const logFile = join(privateDir, 'logs', 'server.log');
const watchdogLog = join(privateDir, 'logs', 'watchdog.log');
const pauseFile = join(privateDir, 'keep-running.paused');
const autoOffFile = join(privateDir, 'auto-start-off');
const lockFile = join(privateDir, 'launch.lock');
const failedFile = join(privateDir, 'update-failed.json');
const installedPath = join(root, 'installed.json');
const keepRunningCmd = join(root, 'Keep Web GIS running.cmd');
const TASK = process.env.WEBGIS_TASK_NAME || 'Web GIS (keep running) - installed copy';
const fromWatchdog = process.env.WEBGIS_FROM_WATCHDOG === '1';

const config = JSON.parse(readFileSync(configPath, 'utf8'));
const port = Number(process.env.WEBGIS_PORT) || Number(config.port) || 8800;
const url = `http://127.0.0.1:${port}/`;
const command = process.argv[2] ?? 'start';
const inWindow = process.argv.includes('--window');
const launcherLog = makeLog(join(privateDir, 'logs', 'launcher.log'));
const said = [];
const say = (text) => {
  console.log(text);
  said.push(String(text));
  if (command !== 'status') launcherLog(`[${fromWatchdog ? 'watchdog' : command}] ${text}`);
};

/** A message window (nothing else is on screen: the shortcuts run this hidden). Never from the watchdog. */
function showMessage(text, icon = 'Warning') {
  if (fromWatchdog || process.env.WEBGIS_NO_MESSAGE === '1' || process.platform !== 'win32') return;
  const q = (t) => `'${String(t).replace(/'/g, "''")}'`;
  const ps = `Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show(${q(text)}, 'Web GIS', 'OK', '${icon}')`;
  try {
    spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch {
    // the start window still says it
  }
}

/** Web GIS could not be opened: what happened (the last lines said) and what to do, in a message window. */
function cannotOpen() {
  const lines = said.filter((l) => l.trim() && !/^\s|^\((?:No administrator|Nothing outside)|^Web GIS goes in/.test(l)).slice(-8);
  showMessage(
    `Web GIS could not be opened.\n\n${lines.join('\n')}\n\nTry "Web GIS" on the Desktop again in a minute. If it still does not open, ` +
      `double-click "Install or update Web GIS" in the team folder, or restart the computer. ` +
      `For the owner of the app: launcher.log and server.log in ${join(privateDir, 'logs')}.`,
  );
}

async function health(timeoutMs = 2000) {
  try {
    const res = await fetch(`${url}api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = await res.json();
    return body && body.ok === true ? body : null;
  } catch {
    return null;
  }
}

/** Whether anything at all listens on the port (to tell "another program uses it" from "nothing there"). */
function portInUse() {
  return new Promise((done) => {
    const socket = connect({ host: '127.0.0.1', port }, () => {
      socket.destroy();
      done(true);
    });
    socket.on('error', () => done(false));
    socket.setTimeout(1500, () => {
      socket.destroy();
      done(false);
    });
  });
}

let quiet = false;
let splashShown = false;

/** Microsoft Edge on this computer (where Windows puts it for all users or for one), or null. */
function edgePath(env = process.env) {
  const tries = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA]
    .filter(Boolean)
    .map((base) => join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  return tries.find((p) => existsSync(p)) ?? null;
}

/** Opens `target` in its own Edge app window (own taskbar button, no tabs or address bar); else the default browser. */
function openWindow(target) {
  const edge = process.env.WEBGIS_BROWSER === 'default' ? null : edgePath();
  try {
    if (edge) {
      spawn(edge, [`--app=${target}`], { detached: true, stdio: 'ignore' }).unref();
      return;
    }
  } catch {
    // the default browser below
  }
  // Explorer opens a web address in the default browser.
  spawn('explorer.exe', [target], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

function openBrowser() {
  if (quiet || process.env.WEBGIS_NO_BROWSER === '1') return;
  if (splashShown) return; // the "Starting Web GIS" page goes to the app by itself
  openWindow(url);
}

/** Web GIS has to be started (10-30 s): a "Starting Web GIS" page at once, which opens the app when it answers. */
function showSplash() {
  if (quiet || splashShown || process.env.WEBGIS_NO_BROWSER === '1') return;
  const page = join(appDir, 'starting.html');
  if (!existsSync(page)) return;
  splashShown = true;
  openWindow(`${pathToFileURL(page).href}#${port}`);
}

function sharedWords(h) {
  const s = h?.sharedFolder;
  if (!s) return 0;
  if (s.from === 'file') {
    say('Shared folder: in use (the AOIs, slides and notes you see are the team\'s).');
    return 0;
  }
  say('');
  say('NOTE: ' + (s.message ?? 'The shared folder is not in use, so this copy shows no shared AOIs.'));
  say('The app has opened anyway; anything saved now stays on this computer only (in the "private" folder).');
  return 2;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The Web GIS server holding the port, if it is one (any copy's server: its command line runs server\src\main.ts). */
function webGisOnPort() {
  // The server this copy started (its pid is kept), if still alive.
  try {
    const pid = Number(readFileSync(pidFile, 'utf8').trim()) || null;
    if (pid) {
      process.kill(pid, 0);
      return pid;
    }
  } catch {
    // not kept, or gone
  }
  // Otherwise whatever listens on the port, if it is a Web GIS server (Windows only; nothing else is touched).
  if (process.platform !== 'win32') return null;
  const ps = `$c = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"; "$($p.ProcessId)|$($p.CommandLine)" }`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  const [pid, cmd] = String(r.stdout ?? '').trim().split('|');
  return pid && isWebGisServer(cmd) ? Number(pid) || null : null;
}

/**
 * A Web GIS server holds the port but does not answer (busy with a big piece of work, or stuck; owner, 27 Nov 2026:
 * a coworker's copy "appears to not be opening up"): wait up to a minute for it, then stop it so a fresh one (and any
 * update) can start. Returns the health answer if it came back, else null (port free again) or 'stuck'.
 */
async function busyOrStuck(pid) {
  say('Web GIS is running but busy; waiting for it (up to a minute) ...');
  for (let i = 0; i < 12; i++) {
    const h = await health(5000);
    if (h) return h;
  }
  say('Web GIS stopped answering, so it is being restarted.');
  try {
    process.kill(pid);
  } catch {
    // gone already
  }
  for (let i = 0; i < 40 && (await portInUse()); i++) await wait(250);
  rmSync(pidFile, { force: true });
  return (await portInUse()) ? 'stuck' : null;
}

function installedVersion() {
  try {
    return JSON.parse(readFileSync(join(root, 'installed.json'), 'utf8')).version || null;
  } catch {
    return null;
  }
}

/** The team's install set this install came from (written by the installer), or null. */
function sourceDir() {
  try {
    const line = readFileSync(join(root, 'install-source.txt'), 'utf8').split(/\r?\n/)[0].trim();
    return line && existsSync(line) ? line : null;
  } catch {
    return null;
  }
}

/** An update (its app.zip) that was brought in but did not start on this computer, so the one before was put back. */
function failedUpdate(manifest) {
  const failed = readJson(failedFile);
  const sha = manifest?.files?.['app.zip']?.sha256;
  return failed && sha && failed.sha256 === sha ? failed : null;
}

/**
 * A newer version in the install set: { src, manifest, plan } or null. One that did not start here before is left
 * out, unless `retryFailed` ("Update now" in the app tries it again).
 */
function newerInSource({ retryFailed = false } = {}) {
  const src = sourceDir();
  if (!src) return null;
  const manifest = readJson(join(src, 'manifest.json'));
  const installed = readJson(installedPath);
  if (!manifest) return null;
  const plan = planInstall(manifest, installed);
  if (!plan.newer || (!retryFailed && failedUpdate(manifest))) return null;
  return { src, manifest, plan };
}

/**
 * null when the update's zips have arrived completely (copied and checked into downloads\, app.zip unpacked into
 * app-new while the app still runs), else why not.
 */
async function notReadyYet(newer) {
  for (const rel of newer.plan.todo.filter((r) => r.endsWith('.zip'))) {
    const want = newer.manifest.files[rel];
    const got = await fetchZip(newer.src, root, rel, want);
    if (!got.ok) return `${rel} ${got.why}`;
    if (rel === 'app.zip') {
      try {
        unpackApp(root, got.local, want.sha256);
      } catch (error) {
        return `app.zip could not be unpacked: ${error?.message ?? error}`;
      }
    }
  }
  return null;
}

const safely = (fn) => {
  try {
    return fn();
  } catch {
    return null;
  }
};

/** Running the copy from inside a OneDrive / SharePoint synced folder: the sync program locks and re-uploads its files. */
function syncedFolderWarning() {
  const here = (root + sep).toLowerCase();
  const synced = [process.env.OneDriveCommercial, process.env.OneDriveConsumer, process.env.OneDrive].filter(Boolean);
  // Team SharePoint libraries sync next to the work OneDrive folder: "OneDrive - <Company>" -> "<Company>\<Site - Library>".
  const work = process.env.OneDriveCommercial;
  if (work) synced.push(join(dirname(work), basename(work).replace(/^OneDrive - /, '')));
  if (synced.some((p) => here.startsWith((p + sep).toLowerCase()))) {
    say('WARNING: this copy of Web GIS is inside a folder that OneDrive / SharePoint syncs. It will be slow and the sync');
    say('program can lock or re-upload its files. Use "Install or update Web GIS" in the team folder: it installs to your own folder.');
    say('');
  }
}

/** The pid holding the start/update lock (another start, update or watchdog restart in progress), or null. */
function lockHolder() {
  try {
    const [pid, at] = readFileSync(lockFile, 'utf8').split('|').map(Number);
    if (!pid || Date.now() - at > 3 * 3600_000) return null;
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error?.code !== 'EPERM') return null;
    }
    return pid;
  } catch {
    return null;
  }
}

/** One start or update at a time (a double-click, "Update now" and the watchdog must not install or start together). */
async function start() {
  mkdirSync(privateDir, { recursive: true });
  for (let i = 0; ; i++) {
    try {
      writeFileSync(lockFile, `${process.pid}|${Date.now()}`, { flag: 'wx' });
      break;
    } catch (error) {
      if (error?.code !== 'EEXIST') break; // cannot lock: carry on as before
      if (!lockHolder()) {
        rmSync(lockFile, { force: true });
        continue;
      }
      if (i === 0) say('Web GIS is being started or updated already (by another window); waiting for that ...');
      if (i >= 360) {
        const h = await health();
        if (h) {
          // The other start or update has the app running: open it.
          say(`Web GIS is running at ${url}`);
          openBrowser();
          return sharedWords(h);
        }
        say('It is still busy (an update can take a while). Try again in a few minutes.');
        return 1;
      }
      await wait(500);
    }
  }
  try {
    unpause(pauseFile); // opening Web GIS ends a "Stop Web GIS" pause of the watchdog
    const code = await startServer();
    if (code !== 1 && !fromWatchdog) ensureKeepRunning(false);
    return code;
  } finally {
    if (lockHolder() === process.pid) rmSync(lockFile, { force: true });
  }
}

async function startServer() {
  syncedFolderWarning();
  const noUpdate = process.argv.includes('--no-update');
  let running = await health();
  // Already running and an update is waiting: opening Web GIS is enough to get it (no "Stop Web GIS" needed). From the
  // Desktop the app is closed only once the update has arrived completely; "Update now" in the app closes it anyway
  // (the page waits for the app to come back, and an incomplete update is left for next time as before).
  const newer = running && !noUpdate ? safely(() => newerInSource({ retryFailed: quiet })) : null;
  if (newer) {
    const why = quiet ? null : await notReadyYet(newer).catch((error) => error?.message ?? String(error));
    if (why) say(`An update (${newer.plan.version}) is still arriving in the team folder (${why}), so the version you have stays open. It is brought in next time.`);
    else {
      say('An update is ready: closing Web GIS for a moment to bring it in.');
      if ((await stop({ pause: false })) === 0) running = null;
    }
  }
  if (running) {
    say(`Web GIS is already running at ${url}`);
    waitingUpdateWords();
    openBrowser();
    return sharedWords(running);
  }
  if (!running && (await portInUse())) {
    const pid = webGisOnPort();
    const back = pid ? await busyOrStuck(pid) : 'other';
    if (back && back !== 'stuck' && back !== 'other') {
      // It answered after all.
      say(`Web GIS is running at ${url}`);
      waitingUpdateWords();
      openBrowser();
      return sharedWords(back);
    }
    if (back === 'stuck') {
      say('Web GIS could not be stopped. Restarting the computer stops it; then open Web GIS again.');
      return 1;
    }
    if (back === 'other') {
      say(`Another program is using port ${port} on this computer, so Web GIS cannot start. Close that program (or restart the computer) and try again.`);
      return 1;
    }
  }
  showSplash();
  // A newer version in the team's install set is brought in now, while the server is not running (nothing is locked).
  let update = null;
  if (!noUpdate) {
    try {
      const next = newerInSource({ retryFailed: quiet });
      if (next) {
        say(`A newer version of Web GIS (${next.plan.version}) is in the team folder; bringing it in first.`);
        const before = readJson(installedPath);
        const r = await runInstall({ src: next.src, dest: root, start: false, log: say, keepPrevious: true });
        if (r.previousApp) update = { before, previousApp: r.previousApp, version: next.plan.version, sha256: next.manifest.files['app.zip']?.sha256 };
      }
    } catch (error) {
      say(`The update check did not work (${error?.message ?? error}); starting the version you have.`);
    }
  }
  let code = await launchServer();
  if (update && code === 1) code = await putPreviousBack(update);
  else if (update) {
    removeQuietly(update.previousApp); // the new version answers: the one before is not needed any more
    rmSync(failedFile, { force: true });
  }
  return code;
}

/**
 * The version just brought in did not start: the app folder it replaced is put back (and recorded in installed.json
 * as installed again), and this update is not tried again from the Desktop until the team folder has another one.
 */
async function putPreviousBack(update) {
  say(`Web GIS ${update.version} did not start on this computer, so the version you had is put back.`);
  const failed = join(root, `app-failed-${Date.now()}`);
  try {
    renameRetry(appDir, failed);
  } catch (error) {
    say(`It could not be put back (${error?.message ?? error}).`);
    return 1;
  }
  try {
    renameRetry(update.previousApp, appDir);
  } catch (error) {
    say(`It could not be put back (${error?.message ?? error}).`);
    safely(() => renameRetry(failed, appDir));
    return 1;
  }
  removeQuietly(failed);
  const now = readJson(installedPath) ?? { files: {} };
  const was = update.before ?? { version: '', files: {} };
  now.version = was.version;
  now.app = was.app;
  if (was.files?.['app.zip']) now.files['app.zip'] = was.files['app.zip'];
  else delete now.files['app.zip'];
  writeJson(installedPath, now);
  writeJson(failedFile, { version: update.version, sha256: update.sha256, at: new Date().toISOString() });
  return launchServer();
}

/** Starts the server of the installed version (hidden), waits until it answers and opens the browser. */
async function launchServer() {
  const v = installedVersion();
  if (v) say(`Installed version: ${v}.`);
  for (const d of ['shared', 'local', 'cache', 'logs']) mkdirSync(join(privateDir, d), { recursive: true });
  const node = process.execPath;
  const main = join(appDir, 'app', 'server', 'src', 'main.ts');
  const hooks = pathToFileURL(join(appDir, 'geometry-hooks.mjs')).href;
  const log = openSync(logFile, 'a');
  writeFileSync(log, `\n--- ${new Date().toISOString()} starting on port ${port}\n`);
  const child = spawn(node, ['--disable-warning=ExperimentalWarning', '--import', hooks, main], {
    cwd: appDir,
    env: { ...process.env, WEBGIS_CONFIG: configPath, WEBGIS_PORT: String(port) },
    detached: true,
    windowsHide: true,
    stdio: ['ignore', log, log],
  });
  closeSync(log);
  let exited = null;
  child.on('exit', (code) => (exited = code ?? -1));
  child.on('error', (error) => {
    exited = -1;
    say(`The server could not be started (${error?.message ?? error}).`);
  });
  child.unref();
  writeFileSync(pidFile, String(child.pid));
  say('Starting Web GIS ...');
  for (let i = 0; i < 180; i++) {
    await wait(500);
    const h = await health();
    if (h) {
      say(`Web GIS is running at ${url}`);
      openBrowser();
      return sharedWords(h);
    }
    if (exited !== null) break;
  }
  say('Web GIS did not start. The last lines of private\\logs\\server.log say:');
  try {
    say(readFileSync(logFile, 'utf8').split(/\r?\n/).slice(-15).join('\n'));
  } catch {
    // no log
  }
  if (exited === null) {
    try {
      process.kill(child.pid);
    } catch {
      // already gone
    }
  }
  rmSync(pidFile, { force: true });
  return 1;
}

/** "Update now" in the app: the server that asked is stopped, the update comes in, the app starts again. */
async function update() {
  quiet = true;
  await wait(800); // the answer to the page goes out first
  return start();
}

/** The app is already running: say if an update is waiting (it is brought in on the next start). */
function waitingUpdateWords() {
  try {
    const newer = newerInSource({ retryFailed: true });
    if (newer && failedUpdate(newer.manifest)) {
      say(`The update ${newer.plan.version} did not start on this computer, so you have the version before it. "Update now" in the app tries it again; please tell the owner of the app.`);
    } else if (newer) say(`An update (${newer.plan.version}) is waiting. Open Web GIS from the Desktop to bring it in.`);
  } catch {
    // no update information: nothing to say
  }
}

async function stop({ pause: pausing = false } = {}) {
  // "Stop Web GIS" by hand: the watchdog leaves it stopped until Web GIS is opened again or the computer restarts.
  if (pausing) pause(pauseFile);
  let pid = null;
  try {
    pid = Number(readFileSync(pidFile, 'utf8').trim()) || null;
  } catch {
    pid = null;
  }
  if (!(await health())) {
    // Not answering is not the same as not running: a busy or stuck server still holds the port (27 Nov 2026).
    const held = (await portInUse()) ? webGisOnPort() : null;
    if (!held) {
      rmSync(pidFile, { force: true });
      say('Web GIS is not running.');
      return 0;
    }
    try {
      process.kill(held);
    } catch {
      // gone already
    }
    for (let i = 0; i < 40 && (await portInUse()); i++) await wait(250);
    rmSync(pidFile, { force: true });
    if (await portInUse()) {
      say('Web GIS did not stop. Restarting the computer stops it.');
      return 1;
    }
    say('Web GIS has stopped.');
    return 0;
  }
  if (!pid) {
    say(`Web GIS is running at ${url}, but it was not started from this folder, so it is left alone.`);
    return 1;
  }
  try {
    process.kill(pid);
  } catch {
    // gone already
  }
  for (let i = 0; i < 40 && (await health()); i++) await wait(250);
  rmSync(pidFile, { force: true });
  if (await health()) {
    say('Web GIS did not stop. Restarting the computer stops it.');
    return 1;
  }
  say('Web GIS has stopped.');
  return 0;
}

async function status() {
  const h = await health();
  say(h ? `Web GIS is running at ${url}` : 'Web GIS is not running.');
  const v = installedVersion();
  if (v) say(`Installed version: ${v}.`);
  if (h) waitingUpdateWords();
  return h ? sharedWords(h) : 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// Keeping it running (watchdog.mjs): a Task Scheduler task for this user starts "Keep Web GIS running.cmd" hidden at
// sign-in (and every few minutes, which does nothing while the watchdog runs).
// ---------------------------------------------------------------------------------------------------------------------
function writeKeepRunningCmd() {
  const text = `@echo off
rem Web GIS: run hidden at sign-in by the Task Scheduler task "${TASK}": keeps Web GIS running.
rem Nothing to do by hand. To turn this off: "Turn auto-start off" in this folder.
setlocal
cd /d "%~dp0"
if exist "%~dp0node-next\\node.exe" (
  rmdir /s /q "%~dp0node-old" 2>nul
  move "%~dp0node" "%~dp0node-old" >nul 2>&1 && move "%~dp0node-next" "%~dp0node" >nul
)
"%~dp0node\\node.exe" "%~dp0app\\launch.mjs" keep-running
rem Keep every line above exactly as it is (a copy of this file that is running reads on from here after an update).
if exist "%~dp0app\\launch.mjs" exit /b 0
${putBackLines('done')}
"%~dp0node\\node.exe" "%~dp0app\\launch.mjs" keep-running
:done
`;
  writeFileSync(keepRunningCmd, text.replace(/\n/g, '\r\n'));
}

function registerTask() {
  writeKeepRunningCmd();
  return registerSignIn({
    name: TASK,
    description: `Starts Web GIS (${root}) at sign-in and brings it back if it stops. To turn it off: "Turn auto-start off" in that folder.`,
    vbsPath: join(appDir, 'run-hidden.vbs'),
    args: [keepRunningCmd],
    workingDir: root,
    tempDir: privateDir,
  });
}

/**
 * Makes sure the sign-in task exists and the watchdog runs, unless auto-start was turned off. `replace`: make the task
 * again even if it exists (after an update: the paths and settings are this version's).
 */
function ensureKeepRunning(replace) {
  if (process.env.WEBGIS_NO_AUTOSTART === '1' || process.platform !== 'win32') return;
  try {
    if (existsSync(autoOffFile)) {
      if (signInItem(TASK)) removeSignIn(TASK);
      return;
    }
    let made = false;
    if (replace || !signInItem(TASK)) {
      const r = registerTask();
      if (!r.ok) {
        say(`Web GIS could not be set to start by itself (${r.detail}). Open it from the Desktop as before.`);
        return;
      }
      made = !replace;
    }
    // Started in the background; a watchdog that already runs ends its new copy at once.
    runSignInNow(TASK);
    if (made) say('Web GIS now starts by itself when you sign in, and restarts if it stops. To turn that off: "Turn auto-start off" in the install folder.');
  } catch (error) {
    say(`Starting by itself could not be set up (${error?.message ?? error}).`);
  }
}

async function autoStart() {
  const what = process.argv[3] ?? 'status';
  if (what === 'off') {
    mkdirSync(privateDir, { recursive: true });
    writeFileSync(autoOffFile, `Auto-start turned off ${new Date().toISOString()}. "Turn auto-start on" in the install folder undoes it.\r\n`);
    const gone = removeSignIn(TASK);
    const stopped = await askWatchdog(root, 'stop');
    say(gone ? 'Auto-start is off: Web GIS no longer starts by itself or restarts when it stops.' : `The task "${TASK}" could not be removed; delete it in Task Scheduler.`);
    if (stopped) say('(Web GIS itself keeps running until you stop it or shut down.)');
    return gone ? 0 : 1;
  }
  if (what === 'on' || what === 'ensure') {
    if (what === 'on') rmSync(autoOffFile, { force: true });
    if (existsSync(autoOffFile)) {
      removeSignIn(TASK);
      say('Auto-start is off on this computer; "Turn auto-start on" in the install folder turns it back on.');
      return 0;
    }
    if (process.env.WEBGIS_NO_AUTOSTART === '1') return 0;
    const r = registerTask();
    if (!r.ok) {
      say(`Auto-start could not be set up: ${r.detail}`);
      return 1;
    }
    runSignInNow(TASK);
    say(`Auto-start is on: Web GIS starts when you sign in and restarts if it stops (${r.detail}).`);
    return 0;
  }
  say(`Sign-in item: ${signInItem(TASK) ?? 'none'}${existsSync(autoOffFile) ? ' (auto-start turned off)' : ''}`);
  say(`Watchdog: ${(await askWatchdog(root, 'status')) ?? 'not running'}`);
  return 0;
}

/** The watchdog: restarts go through "launch.mjs start --no-update" in a new process (this version's code, the lock). */
async function keepRunningLoop() {
  if (existsSync(autoOffFile)) return 0;
  const startViaLaunch = (log) =>
    new Promise((done) => {
      const child = spawn(process.execPath, [join(appDir, 'launch.mjs'), 'start', '--no-update'], {
        cwd: root,
        env: { ...process.env, WEBGIS_NO_BROWSER: '1', WEBGIS_FROM_WATCHDOG: '1', WEBGIS_PORT: String(port) },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      child.on('error', (error) => {
        log(`could not run launch.mjs start: ${error.message}`);
        done();
      });
      child.on('exit', (code) => {
        for (const line of out.split(/\r?\n/).filter(Boolean).slice(-6)) log(`  ${line}`);
        log(`launch.mjs start ended (${code})`);
        done();
      });
    });
  return keepRunning({
    root,
    port,
    logFile: watchdogLog,
    pauseFile,
    busy: () => lockHolder() !== null,
    isOurs: isWebGisServer,
    startServer: startViaLaunch,
    label: 'installed copy',
  });
}

const run = { start, stop: () => stop({ pause: true }), status, update, 'keep-running': keepRunningLoop, 'auto-start': autoStart }[command];
if (!run) {
  say('Use: start, stop, status, update, keep-running or auto-start off|on|ensure|status.');
  process.exit(1);
}
if (!existsSync(join(appDir, 'app', 'server', 'src', 'main.ts'))) {
  say('This install of Web GIS is not complete (app\\app\\server is missing). Double-click "Install or update Web GIS" in the team folder.');
  if (command === 'start' || command === 'update') cannotOpen();
  process.exit(1);
}
let code = 1;
try {
  code = await run();
} catch (error) {
  say(`Something went wrong: ${error?.stack ?? error?.message ?? error}`);
}
if (code === 1 && (command === 'start' || command === 'update')) cannotOpen();
else if (code === 2 && command === 'start' && !quiet) {
  // Opened, but on a private folder: say so in a window (the shortcuts run this hidden, so nobody reads the text).
  showMessage(said.filter((l) => l.trim() && !/^Installed version|^Web GIS is (already )?running/.test(l)).join('\n'), 'Information');
} else if (inWindow) {
  // "Stop Web GIS" and the auto-start shortcuts: what was done, in a window.
  showMessage(said.filter((l) => l.trim()).join('\n') || 'Done.', code === 0 ? 'Information' : 'Warning');
}
// Shortcuts of an older kind (black window, no Start menu entry) or missing: made again (never two of one name).
if ((command === 'start' || command === 'update') && !fromWatchdog && process.platform === 'win32' && process.env.WEBGIS_NO_SHORTCUTS !== '1') {
  try {
    if (!shortcutsCurrent(root)) makeShortcuts(root);
  } catch (error) {
    launcherLog(`[${command}] the shortcuts could not be made again: ${error?.message ?? error}`);
  }
}
process.exit(code);
