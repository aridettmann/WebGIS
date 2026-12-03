// The keep-running watchdog's rules (tools/coworker/watchdog.mjs): when a restart is due, the pause after "Stop Web GIS",
// what counts as a Web GIS server, and the log's size limit. Pure parts only; nothing is started or registered.
import { existsSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module without types
import { decide, isPaused, isWebGisServer, makeLog, pipeName } from '../coworker/watchdog.mjs';

const fresh = { misses: 0, first: true };
const down = { answering: false, paused: false, busy: false, portInUse: true };

describe('watchdog decisions', () => {
  it('starts at once when it starts and nothing listens', () => {
    expect(decide(fresh, { ...down, portInUse: false }).action).toBe('start');
  });

  it('restarts only after three missed answers in a row', () => {
    let state = fresh;
    const actions: string[] = [];
    for (let i = 0; i < 3; i++) {
      const step = decide(state, down);
      actions.push(step.action);
      state = step.state;
    }
    expect(actions).toEqual(['wait', 'wait', 'restart']);
    expect(state.misses).toBe(0);
  });

  it('an answer in between starts the count again (a busy server is left alone)', () => {
    let state = decide(fresh, down).state;
    state = decide(state, down).state;
    state = decide(state, { ...down, answering: true }).state;
    expect(decide(state, down).action).toBe('wait');
  });

  it('does nothing while paused or while a start or update is under way', () => {
    let state = { misses: 2, first: false };
    expect(decide(state, { ...down, paused: true }).action).toBe('none');
    state = { misses: 2, first: false };
    expect(decide(state, { ...down, busy: true }).action).toBe('none');
    expect(decide(fresh, { ...down, portInUse: false, paused: true }).action).toBe('none');
  });
});

describe('watchdog helpers', () => {
  it('recognises Web GIS servers by their command line only', () => {
    expect(isWebGisServer('"C:\\code\\tools\\node\\node.exe" app/server/src/main.ts')).toBe(true);
    expect(isWebGisServer('C:\\WebGIS\\node\\node.exe --import file:///C:/WebGIS/app/geometry-hooks.mjs C:\\WebGIS\\app\\app\\server\\src\\main.ts')).toBe(true);
    expect(isWebGisServer('"C:\\Program Files\\Other\\other.exe" --port 8800')).toBe(false);
    expect(isWebGisServer('python -m http.server 8800')).toBe(false);
  });

  it('a pause counts only if written since the computer started', () => {
    const dir = mkdtempSync(join(tmpdir(), 'webgis-watchdog-'));
    const f = join(dir, 'paused');
    expect(isPaused(f)).toBe(false);
    writeFileSync(f, 'x');
    expect(isPaused(f, Date.now() - 3600_000)).toBe(true);
    const old = new Date(Date.now() - 2 * 86_400_000);
    utimesSync(f, old, old);
    expect(isPaused(f, Date.now() - 3600_000)).toBe(false);
  });

  it('keeps the log small (one previous file)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'webgis-watchdog-'));
    const f = join(dir, 'watchdog.log');
    const log = makeLog(f, 200);
    for (let i = 0; i < 20; i++) log(`line ${i} ${'x'.repeat(20)}`);
    expect(existsSync(join(dir, 'watchdog.previous.log'))).toBe(true);
    expect(statSync(f).size).toBeLessThan(260);
    expect(readFileSync(f, 'utf8')).toContain('line 19');
  });

  it('one pipe per copy', () => {
    expect(pipeName('C:\\WebGIS')).toBe(pipeName('c:\\webgis'));
    expect(pipeName('C:\\WebGIS')).not.toBe(pipeName('C:\\code\\web-gis'));
  });
});
