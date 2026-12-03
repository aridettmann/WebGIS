// Keeps a Web GIS server running (owner, 30 Nov 2026: after a reboot the browser said "127.0.0.1 refused to connect";
// "make it so that the webGIS will never do this ... also on other computers"). Shared by the owner's copy
// (tools/keep_running.mjs) and coworker installs (launch.mjs keep-running), where it sits in app\ next to launch.mjs.
//
// How a restart is decided: the server is asked GET /api/health every minute with a 10 s time limit. A server that is
// busy with a big request (some take 10-20 s) is never stopped for one missed answer: only after 3 missed answers in a
// row (about 2-3 minutes without an answer) is anything done, and then only if nothing listens on the port (start it)
// or what listens is a Web GIS server (its command line runs ...server\src\main.ts: stop it, then start it). Any other
// program on the port is left alone. When the watchdog itself starts (at sign-in) and nothing listens on the port, the
// server is started at once. "Stop Web GIS" pauses the watchdog until the app is opened again or the computer restarts.
//
// One watchdog per copy: it holds a named pipe (Windows frees it when the process ends, so there is no stale lock),
// and a second one exits at once. The pipe also takes "stop" (to end the watchdog) and "status".
//
// Sign-in item: a Task Scheduler task for this user only (sign-in trigger for this user + a repeat every 5 minutes that
// brings back a watchdog that ended; no administrator rights needed), run hidden through run-hidden.vbs. If Task
// Scheduler refuses, a shortcut in the user's Startup folder is used instead (sign-in only).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { uptime } from 'node:os';
import { dirname, join } from 'node:path';
import { hiddenCommand } from './installer.mjs';

export const EVERY_MS = 60_000;
export const TIMEOUT_MS = 10_000;
export const MISSES_BEFORE_RESTART = 3;
export const REPEAT_MINUTES = 5;
export const LOG_MAX_BYTES = 1_000_000;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** A short log that never grows past ~1 MB: the full file becomes <name>.previous.log (one generation kept). */
export function makeLog(file, maxBytes = LOG_MAX_BYTES) {
  return (line) => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      try {
        if (statSync(file).size > maxBytes) renameSync(file, file.replace(/(\.log)?$/, '.previous.log'));
      } catch {
        // no log yet
      }
      appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
    } catch {
      // a log that cannot be written must never stop the watchdog
    }
  };
}

export async function healthy(port, timeoutMs = TIMEOUT_MS) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return false;
    const body = await res.json();
    return body?.ok === true;
  } catch {
    return false;
  }
}

/** Whether anything at all accepts connections on the port. */
export function portInUse(port) {
  return new Promise((done) => {
    const socket = connect({ host: '127.0.0.1', port }, () => {
      socket.destroy();
      done(true);
    });
    socket.on('error', () => done(false));
    socket.setTimeout(3000, () => {
      socket.destroy();
      done(false);
    });
  });
}

/** A Web GIS server's command line (any copy: the owner's runs app/server/src/main.ts, an install ...\app\app\server\src\main.ts). */
export const isWebGisServer = (commandLine) => /server[\\/]src[\\/]main\.ts/i.test(commandLine ?? '');

/**
 * What listens on the port: { pid, commandLine }, null when nothing does, or 'unknown' when Windows could not say
 * (then nothing is stopped).
 */
export function listenerOnPort(port) {
  if (process.platform !== 'win32') return 'unknown';
  const ps = `$c = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"; "$($c.OwningProcess)|$($p.CommandLine)" } else { 'none' }`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  const out = String(r.stdout ?? '').trim();
  if (r.status !== 0 || !out) return 'unknown';
  if (out === 'none') return null;
  const at = out.indexOf('|');
  const pid = Number(out.slice(0, at));
  return pid ? { pid, commandLine: out.slice(at + 1) } : 'unknown';
}

/** When this computer last started (ms). A pause written before then no longer counts. */
export const bootTime = () => Date.now() - uptime() * 1000;

/** Paused by "Stop Web GIS": the file exists and was written since the computer last started. */
export function isPaused(pauseFile, boot = bootTime()) {
  try {
    return statSync(pauseFile).mtimeMs > boot - 60_000;
  } catch {
    return false;
  }
}

export function pause(pauseFile) {
  mkdirSync(dirname(pauseFile), { recursive: true });
  writeFileSync(pauseFile, `Paused by Stop Web GIS at ${new Date().toISOString()}. Opening Web GIS again, or restarting the computer, ends the pause.\r\n`);
}

export const unpause = (pauseFile) => rmSync(pauseFile, { force: true });

/**
 * The decision after one health check (pure). state: { misses, first }. Returns the next state and what to do:
 * 'none' (answering, paused or busy starting), 'wait' (a miss, not enough yet), 'start' (first check, nothing on the
 * port) or 'restart' (enough misses in a row).
 */
export function decide(state, seen, limit = MISSES_BEFORE_RESTART) {
  if (seen.answering) return { state: { misses: 0, first: false }, action: 'none', why: state.misses ? 'answering again' : null };
  if (seen.paused) return { state: { misses: 0, first: false }, action: 'none', why: 'paused' };
  if (seen.busy) return { state: { misses: 0, first: false }, action: 'none', why: 'being started or updated' };
  if (state.first && !seen.portInUse) return { state: { misses: 0, first: false }, action: 'start', why: 'not running' };
  const misses = state.misses + 1;
  if (misses >= limit) return { state: { misses: 0, first: false }, action: 'restart', why: `no answer ${misses} times in a row` };
  return { state: { misses, first: false }, action: 'wait', why: `no answer (${misses} of ${limit})` };
}

/** The pipe that marks "a watchdog runs for this copy" (one per folder). */
export function pipeName(root) {
  const id = createHash('sha1').update(String(root).toLowerCase()).digest('hex').slice(0, 12);
  return `\\\\.\\pipe\\webgis-keep-running-${id}`;
}

/** Sends a word to a running watchdog; its answer, or null when none runs. */
export function askWatchdog(root, word, timeoutMs = 3000) {
  return new Promise((done) => {
    let answer = '';
    const socket = connect(pipeName(root), () => socket.write(`${word}\n`));
    socket.on('data', (d) => (answer += d));
    socket.on('end', () => done(answer.trim() || 'ok'));
    socket.on('error', () => done(null));
    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      done(answer.trim() || null);
    });
  });
}

/** Takes the one-watchdog lock; false when another watchdog holds it. `onWord(word)` answers "stop" / "status". */
function takeLock(root, onWord) {
  return new Promise((done) => {
    const server = createServer((socket) => {
      let text = '';
      socket.on('data', (d) => {
        text += d;
        if (text.includes('\n')) socket.end(onWord(text.trim()) + '\n');
      });
      socket.on('error', () => {});
    });
    server.on('error', () => done(false));
    server.listen(pipeName(root), () => done(true));
  });
}

/**
 * Runs forever (until "stop"). opts: { root, port, logFile, pauseFile, startServer(log) -> Promise, busy() -> bool,
 * isOurs(commandLine) -> bool, everyMs, timeoutMs, limit, label }.
 */
export async function keepRunning(opts) {
  const { root, port, logFile, pauseFile, startServer } = opts;
  const busy = opts.busy ?? (() => false);
  const isOurs = opts.isOurs ?? isWebGisServer;
  const everyMs = opts.everyMs ?? EVERY_MS;
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
  const limit = opts.limit ?? MISSES_BEFORE_RESTART;
  const log = makeLog(logFile);
  let note = 'starting';
  let stopping = false;
  const got = await takeLock(root, (word) => {
    if (word === 'stop') {
      stopping = true;
      log('stopped by request (the server is left as it is)');
      setTimeout(() => process.exit(0), 200);
      return 'stopping';
    }
    return `running pid ${process.pid} port ${port}: ${note}`;
  });
  if (!got) return 0; // another watchdog looks after this copy (the 5-minute repeat lands here): nothing to say
  log(`watchdog started (pid ${process.pid}, port ${port}${opts.label ? `, ${opts.label}` : ''})`);
  if (existsSync(pauseFile) && !isPaused(pauseFile)) {
    unpause(pauseFile);
    log('a pause from before the computer restarted was cleared');
  }
  let state = { misses: 0, first: true };
  let lastWhy = null;
  for (;;) {
    if (stopping) return 0;
    try {
      const answering = await healthy(port, timeoutMs);
      const seen = { answering, paused: !answering && isPaused(pauseFile), busy: !answering && busy(), portInUse: answering || (await portInUse(port)) };
      const step = decide(state, seen, limit);
      state = step.state;
      note = step.why ?? 'answering';
      if (step.why && step.why !== lastWhy) log(step.why);
      lastWhy = step.why;
      if (step.action === 'start' || step.action === 'restart') {
        await restart(step.action, { port, isOurs, startServer, log, pauseFile });
        lastWhy = null;
      }
    } catch (error) {
      log(`check failed: ${error?.message ?? error}`);
    }
    await wait(everyMs);
  }
}

async function restart(action, { port, isOurs, startServer, log, pauseFile }) {
  const holder = listenerOnPort(port);
  if (holder === 'unknown') {
    if (await portInUse(port)) {
      log(`cannot tell what holds port ${port}: left alone`);
      return;
    }
  } else if (holder) {
    if (!isOurs(holder.commandLine)) {
      log(`port ${port} is used by another program (pid ${holder.pid}): left alone`);
      return;
    }
    log(`stopping the Web GIS server that does not answer (pid ${holder.pid})`);
    try {
      process.kill(holder.pid);
    } catch {
      // gone already
    }
    for (let i = 0; i < 60 && (await portInUse(port)); i++) await wait(250);
    if (await portInUse(port)) {
      log(`the server (pid ${holder.pid}) did not stop: trying again later`);
      return;
    }
  }
  if (isPaused(pauseFile)) return; // "Stop Web GIS" while we were deciding
  log(action === 'start' ? 'starting the server' : 'starting the server again');
  const t0 = Date.now();
  try {
    await startServer(log);
  } catch (error) {
    log(`starting failed: ${error?.message ?? error}`);
  }
  log((await healthy(port)) ? `server answering (${Math.round((Date.now() - t0) / 1000)} s)` : 'server not answering yet (checked again in a minute)');
}

// ---------------------------------------------------------------------------------------------------------------------
// The sign-in item.
// ---------------------------------------------------------------------------------------------------------------------
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const quoteArg = (a) => `"${a}"`;
const startupFolder = () => join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const startupLink = (name) => join(startupFolder(), `${name.replace(/[\\/:*?"<>|]/g, '')}.lnk`);

/** The hidden way to run `args`: wscript + run-hidden.vbs when VBScript works here, else conhost --headless. */
export { hiddenCommand };

function taskXml({ description, command, args, workingDir }) {
  const user = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`;
  const start = new Date(Date.now() - 86_400_000);
  const boundary = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}T00:00:00`;
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>${xml(description)}</Description></RegistrationInfo>
  <Triggers>
    <LogonTrigger><Enabled>true</Enabled><UserId>${xml(user)}</UserId></LogonTrigger>
    <TimeTrigger><Repetition><Interval>PT${REPEAT_MINUTES}M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition><StartBoundary>${boundary}</StartBoundary><Enabled>true</Enabled></TimeTrigger>
  </Triggers>
  <Principals><Principal id="Author"><UserId>${xml(user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec><Command>${xml(command)}</Command><Arguments>${xml(args.map(quoteArg).join(' '))}</Arguments><WorkingDirectory>${xml(workingDir)}</WorkingDirectory></Exec>
  </Actions>
</Task>
`;
}

/** Whether the sign-in item exists: 'task', 'startup' or null. */
export function signInItem(name) {
  if (process.platform !== 'win32') return null;
  const q = spawnSync('schtasks.exe', ['/Query', '/TN', name], { windowsHide: true, encoding: 'utf8', timeout: 20000 });
  if (q.status === 0) return 'task';
  return existsSync(startupLink(name)) ? 'startup' : null;
}

/**
 * Makes (or replaces) the sign-in item `name` running `args` hidden. Only this user's own scheduled tasks or Startup
 * folder are touched. Returns { ok, how: 'task' | 'startup', detail }.
 */
export function registerSignIn({ name, description, vbsPath, args, workingDir, tempDir }) {
  if (process.platform !== 'win32') return { ok: false, how: null, detail: 'Windows only' };
  const run = hiddenCommand(vbsPath, args);
  mkdirSync(tempDir, { recursive: true });
  const file = join(tempDir, `sign-in-task-${process.pid}.xml`);
  writeFileSync(file, '\ufeff' + taskXml({ description, ...run, workingDir }), 'utf16le');
  const r = spawnSync('schtasks.exe', ['/Create', '/TN', name, '/XML', file, '/F'], { windowsHide: true, encoding: 'utf8', timeout: 30000 });
  rmSync(file, { force: true });
  if (r.status === 0) {
    rmSync(startupLink(name), { force: true }); // never two sign-in items for one copy
    return { ok: true, how: 'task', detail: `Task Scheduler task "${name}" (at sign-in, and every ${REPEAT_MINUTES} minutes if the watchdog has ended)` };
  }
  // Task Scheduler refused: a shortcut in this user's Startup folder (sign-in only).
  const lnk = startupLink(name);
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const ps = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut(${q(lnk)});$s.TargetPath=${q(run.command)};$s.Arguments=${q(run.args.map(quoteArg).join(' '))};$s.WorkingDirectory=${q(workingDir)};$s.WindowStyle=7;$s.Description=${q(description)};$s.Save()`;
  const s = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, encoding: 'utf8', timeout: 30000 });
  if (s.status === 0 && existsSync(lnk)) return { ok: true, how: 'startup', detail: `Startup folder shortcut ${lnk} (Task Scheduler said: ${String(r.stderr || r.stdout).trim()})` };
  return { ok: false, how: null, detail: `Task Scheduler: ${String(r.stderr || r.stdout).trim()}; Startup folder: ${String(s.stderr).trim()}` };
}

/** Runs the sign-in item now (so the watchdog starts without waiting for the next sign-in). */
export function runSignInNow(name) {
  const how = signInItem(name);
  if (how === 'task') return spawnSync('schtasks.exe', ['/Run', '/TN', name], { windowsHide: true, encoding: 'utf8', timeout: 20000 }).status === 0;
  if (how === 'startup') {
    const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
    return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath ${q(startupLink(name))}`], { windowsHide: true, timeout: 20000 }).status === 0;
  }
  return false;
}

/** Removes the sign-in item (task and Startup shortcut). True when nothing is left. */
export function removeSignIn(name) {
  if (process.platform !== 'win32') return true;
  if (spawnSync('schtasks.exe', ['/Query', '/TN', name], { windowsHide: true, timeout: 20000 }).status === 0) {
    spawnSync('schtasks.exe', ['/Delete', '/TN', name, '/F'], { windowsHide: true, encoding: 'utf8', timeout: 20000 });
  }
  rmSync(startupLink(name), { force: true });
  return signInItem(name) === null;
}

/** Reads a small text file, or ''. */
export const readText = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};
