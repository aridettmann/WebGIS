// Keeps the owner's Web GIS server (this repo, port 8800) running: starts it at sign-in and brings it back if it stops
// (docs/dev/running.md, "Keeping it running"). The watchdog itself is tools/coworker/watchdog.mjs (shared with coworker
// installs). Run by the portable Node:
//
//   node tools/keep_running.mjs install   make the sign-in task "Web GIS (keep running)" for this Windows user and start it now
//   node tools/keep_running.mjs remove    remove the task and end the watchdog (the server is left running)
//   node tools/keep_running.mjs stop      stop the server and pause the watchdog until "Start Web GIS" or a restart
//   node tools/keep_running.mjs status    task, watchdog and server
//   node tools/keep_running.mjs run       the watchdog itself (what the task runs, hidden); never opens a browser
// Log: logs\watchdog.log (about 1 MB at most, then logs\watchdog.previous.log). No administrator rights needed.
import { spawn } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  askWatchdog,
  healthy,
  isPaused,
  keepRunning,
  listenerOnPort,
  makeLog,
  pause,
  portInUse,
  registerSignIn,
  removeSignIn,
  runSignInNow,
  signInItem,
} from './coworker/watchdog.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TASK = 'Web GIS (keep running)';
// The owner's server is 8800; the old app (8796) and test servers are never touched. WEBGIS_PORT (tests only, `run` and
// `status`) watches another port with its own log, pause file and lock, like "Start Web GIS.cmd" does.
const port = Number(process.env.WEBGIS_PORT) || 8800;
const tag = port === 8800 ? '' : `-${port}`;
const lockRoot = port === 8800 ? repo : `${repo}#${port}`;
const logs = join(repo, 'logs');
const logFile = join(logs, `watchdog${tag}.log`);
const pauseFile = join(logs, `watchdog${tag}.paused`);
const node = process.execPath;
const say = (t) => console.log(t);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** This repo's server: `node app/server/src/main.ts` started from the repo, or with its full path (a coworker install's is left alone). */
const isOurs = (cmd) => {
  const c = String(cmd ?? '').toLowerCase();
  return c.includes('app/server/src/main.ts') || c.includes(String.raw`web-gis\app\server\src\main.ts`);
};

/** Starts the server the way "Start Web GIS.cmd" does (hidden, logs in logs\server.*.log) and waits up to 90 s. */
async function startServer(log) {
  mkdirSync(logs, { recursive: true });
  for (const k of ['out', 'err']) {
    const f = join(logs, `server${tag}.${k}.log`);
    if (existsSync(f)) copyFileSync(f, join(logs, `server${tag}.${k}.previous.log`));
  }
  const out = openSync(join(logs, `server${tag}.out.log`), 'w');
  const err = openSync(join(logs, `server${tag}.err.log`), 'w');
  const env = { ...process.env, WEBGIS_PORT: String(port) };
  const child = spawn(node, ['app/server/src/main.ts'], { cwd: repo, env, detached: true, windowsHide: true, stdio: ['ignore', out, err] });
  closeSync(out);
  closeSync(err);
  let exited = null;
  child.on('exit', (code) => (exited = code ?? -1));
  child.unref();
  log(`server started (pid ${child.pid})`);
  for (let i = 0; i < 90 && exited === null; i++) {
    if (await healthy(port, 2000)) return;
    await wait(1000);
  }
  if (exited !== null) log(`the server ended at once (exit ${exited}); see logs\\server.err.log`);
}

async function install() {
  if (port !== 8800) {
    say('The sign-in task is for port 8800 only (WEBGIS_PORT is for test runs of "run").');
    return 1;
  }
  const r = registerSignIn({
    name: TASK,
    description: 'Starts the Web GIS server (port 8800) at sign-in and brings it back if it stops. Remove: node tools/keep_running.mjs remove (docs/dev/running.md).',
    vbsPath: join(repo, 'tools', 'coworker', 'run-hidden.vbs'),
    args: [node, join(repo, 'tools', 'keep_running.mjs'), 'run'],
    workingDir: repo,
    tempDir: logs,
  });
  if (!r.ok) {
    say(`The sign-in item could not be made: ${r.detail}`);
    return 1;
  }
  say(`Made: ${r.detail}.`);
  makeLog(logFile)(`sign-in item made: ${r.how}`);
  say(runSignInNow(TASK) ? 'The watchdog has been started.' : 'Could not start it now; it starts at the next sign-in.');
  return 0;
}

async function remove() {
  const gone = removeSignIn(TASK);
  const answer = await askWatchdog(lockRoot, 'stop');
  makeLog(logFile)('sign-in item removed');
  say(gone ? `Removed "${TASK}".` : `"${TASK}" could not be removed; delete it in Task Scheduler.`);
  say(answer ? 'The watchdog has ended. The server is left running.' : 'No watchdog was running.');
  return gone ? 0 : 1;
}

async function stop() {
  pause(pauseFile);
  makeLog(logFile)('paused by "stop"');
  const holder = listenerOnPort(port);
  if (!holder || holder === 'unknown') {
    say(holder ? 'Could not tell what runs on port 8800; nothing stopped.' : 'Web GIS is not running.');
  } else if (!isOurs(holder.commandLine)) {
    say(`Port 8800 is used by another program (pid ${holder.pid}); left alone.`);
  } else {
    process.kill(holder.pid);
    for (let i = 0; i < 40 && (await portInUse(port)); i++) await wait(250);
    say((await portInUse(port)) ? 'The server did not stop.' : 'Web GIS has stopped.');
  }
  say('The watchdog is paused until "Start Web GIS" is opened or the laptop restarts.');
  return 0;
}

async function status() {
  say(`Sign-in item: ${signInItem(TASK) ?? 'none'}`);
  say(`Watchdog: ${(await askWatchdog(lockRoot, 'status')) ?? 'not running'}${isPaused(pauseFile) ? ' (paused)' : ''}`);
  say(`Server: ${(await healthy(port)) ? 'answering' : 'not answering'} on http://127.0.0.1:${port}/`);
  return 0;
}

const run = () =>
  keepRunning({ root: lockRoot, port, logFile, pauseFile, isOurs, startServer, label: 'owner copy' });

const commands = { install, remove, stop, status, run };
const command = commands[process.argv[2]];
if (!command) {
  say('Use: install, remove, stop, status or run.');
  process.exit(1);
}
process.exit(await command());
