// Team activity (owner, 7 Dec 2026): records, encryption, the installer's record and the owner-only screen.
// Temporary folders only; invented logins.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import {
  ActivityRecorder,
  KEEP_DAYS,
  activityDir,
  activityFile,
  checkViewerSetting,
  classifyRequest,
  emptyRecord,
  personRow,
  recordAction,
  recordBeat,
  statusOf,
  useLabel,
  emptyCounts,
  viewerAllowed,
} from '../src/activity.ts';
import { decryptActivity, encryptActivity } from '../src/activityCrypto.ts';
import { encryptActivity as installerEncrypt, recordInstallActivity } from '../../../tools/coworker/installer.mjs';
import { makeActivityKeys, privateKeyPlaceProblem } from '../../../tools/make-activity-key.mjs';
import { buildFixtureStore } from './fixtureStore.ts';

const tmp = (): string => mkdtempSync(join(tmpdir(), 'webgis-activity-'));
const keyDir = tmp();
const keys = makeActivityKeys({ privatePath: join(keyDir, 'local', 'activity-private.pem'), publicPath: join(keyDir, 'data', 'activity-public.pem'), repo: join(keyDir, 'repo') });
const PUB = readFileSync(keys.publicPath, 'utf8');
const PRIV = readFileSync(keys.privatePath, 'utf8');
const at = (s: string): Date => new Date(s);

describe('activity record (pure)', () => {
  it('joins beats less than 5 minutes apart into one session and counts the time between', () => {
    const r = emptyRecord('jane.citizen');
    recordBeat(r, at('2026-12-07T01:00:00Z'));
    recordBeat(r, at('2026-12-07T01:02:00Z'));
    recordBeat(r, at('2026-12-07T01:04:00Z'));
    expect(r.sessions).toEqual([{ start: '2026-12-07T01:00:00.000Z', end: '2026-12-07T01:04:00.000Z' }]);
    expect(r.totals.activeSeconds).toBe(240);
    // A gap of 5 minutes or more starts a new session and adds no time.
    recordBeat(r, at('2026-12-07T01:09:00Z'));
    expect(r.sessions).toHaveLength(2);
    expect(r.totals.activeSeconds).toBe(240);
    expect(r.firstOpenedAt).toBe('2026-12-07T01:00:00.000Z');
    expect(r.lastSeenAt).toBe('2026-12-07T01:09:00.000Z');
  });

  it('keeps the last 90 days of sessions and days, and the running totals', () => {
    const r = emptyRecord('jane.citizen');
    recordBeat(r, at('2026-08-01T01:00:00Z'));
    recordBeat(r, at('2026-08-01T01:03:00Z'));
    recordAction(r, 'versionsSaved', at('2026-08-01T01:03:00Z'));
    const later = new Date(Date.parse('2026-08-01T01:03:00Z') + (KEEP_DAYS + 2) * 86_400_000);
    recordBeat(r, later);
    expect(r.sessions).toHaveLength(1);
    expect(Object.keys(r.days)).toHaveLength(1);
    expect(r.totals.versionsSaved).toBe(1);
    expect(r.totals.activeSeconds).toBe(180);
  });

  it('counts requests by kind, successful ones only', () => {
    expect(classifyRequest('POST', '/api/aois', 201)).toBe('aoisCreated');
    expect(classifyRequest('POST', '/api/aois', 409)).toBeNull();
    expect(classifyRequest('POST', '/api/aois/:id/variations/:vid/versions', 201)).toBe('versionsSaved');
    expect(classifyRequest('POST', '/api/aois/:id/variations/:vid/turbines', 201)).toBe('versionsSaved');
    expect(classifyRequest('POST', '/api/aois/:id/variations', 201)).toBe('variationsCreated');
    expect(classifyRequest('POST', '/api/change-requests', 201)).toBe('changeRequests');
    expect(classifyRequest('GET', '/api/aois/:id/export', 200)).toBe('exports');
    expect(classifyRequest('PUT', '/api/aois/:id/variations/:vid/slides', 200)).toBe('slidesSaved');
    expect(classifyRequest('GET', '/api/aois', 200)).toBeNull();
    expect(classifyRequest('POST', '/api/activity/beat', 204)).toBeNull();
    expect(classifyRequest('POST', '/api/aoi-files', 200)).toBeNull(); // dry runs use the same route
  });

  it('labels each day and says where each person stands', () => {
    const c = emptyCounts();
    expect(useLabel(c)).toBeNull();
    expect(useLabel({ ...c, activeSeconds: 60 })).toBe('Looked at the map only');
    expect(useLabel({ ...c, activeSeconds: 60, versionsSaved: 2 })).toBe('Edited AOIs');
    expect(useLabel({ ...c, changeRequests: 1 })).toBe('Edited AOIs');
    expect(useLabel({ ...c, versionsSaved: 2 }, 1)).toBe('Made new AOIs');
    expect(statusOf({ installStartedAt: 'x', installFinishedAt: null, firstOpenedAt: null })).toBe('Install not finished');
    expect(statusOf({ installStartedAt: 'x', installFinishedAt: 'y', firstOpenedAt: null })).toBe('Installed, never opened');
    expect(statusOf({ installStartedAt: null, installFinishedAt: null, firstOpenedAt: 'z' })).toBe('Active');
  });

  it('a person row: new AOIs from the store, active time over 7 and 30 days, the latest kind of use', () => {
    const now = at('2026-12-07T05:00:00Z');
    const r = emptyRecord('jane.citizen');
    recordBeat(r, at('2026-11-20T01:00:00Z'));
    recordBeat(r, at('2026-11-20T01:02:00Z'));
    recordBeat(r, at('2026-12-06T01:00:00Z'));
    recordBeat(r, at('2026-12-06T01:04:00Z'));
    const aois = [{ id: 'a-1', name: 'Hill', createdAt: '2026-12-06T01:01:00Z', state: 'vic', abandoned: false }];
    const row = personRow('jane.citizen', 'Jane Citizen', r, null, aois, now);
    expect(row.active7).toBe(240);
    expect(row.active30).toBe(360);
    expect(row.newAois30).toBe(1);
    expect(row.newAoisTotal).toBe(1);
    expect(row.lastLabel).toBe('Made new AOIs');
    expect(row.days.find((d) => d.date === row.days.at(-1)!.date)!.label).toBe('Looked at the map only');
    expect(row.status).toBe('Active');
  });
});

describe('encryption', () => {
  it('round trip; another file name or a damaged file does not open', () => {
    const value = { login: 'jane.citizen', totals: { exports: 3 } };
    const env = encryptActivity(PUB, 'jane.citizen.json', value);
    expect(JSON.stringify(env)).not.toContain('jane');
    expect(decryptActivity(PRIV, 'jane.citizen.json', env)).toEqual(value);
    expect(() => decryptActivity(PRIV, 'sam.example.json', env)).toThrow();
    expect(() => decryptActivity(PRIV, 'jane.citizen.json', { ...env, data: Buffer.from('nope').toString('base64') })).toThrow();
  });

  it("the installer's copy writes files the server opens", () => {
    const env = installerEncrypt(PUB, 'jane.citizen.install.json', { a: 1 });
    expect(decryptActivity(PRIV, 'jane.citizen.install.json', env)).toEqual({ a: 1 });
  });

  it('the key tool refuses synced folders, the repository and replacing keys', () => {
    expect(privateKeyPlaceProblem('C:/Users/x/OneDrive - Example/keys/k.pem')).toMatch(/synced/);
    expect(privateKeyPlaceProblem(join(keyDir, 'repo', 'k.pem'), join(keyDir, 'repo'))).toMatch(/repository/);
    expect(() => makeActivityKeys({ privatePath: keys.privatePath, publicPath: keys.publicPath, repo: join(keyDir, 'repo') })).toThrow(/there already/);
    expect(PRIV).toMatch(/BEGIN PRIVATE KEY/);
    expect(PUB).toMatch(/BEGIN PUBLIC KEY/);
  });
});

describe('recorder: own file only, encrypted, nothing without the key', () => {
  it("writes only its own login's file, encrypted", async () => {
    const shared = tmp();
    const local = tmp();
    const other = join(shared, 'sam.example.json');
    writeFileSync(other, '{"someone":"else"}');
    const rec = new ActivityRecorder({ user: 'Jane.Citizen', localDataDir: local, sharedDir: shared, publicKeyPath: keys.publicPath, computer: 'PC-1' });
    rec.beat();
    rec.action('aoisCreated');
    await rec.flush();
    expect(readdirSync(shared).sort()).toEqual(['jane.citizen.json', 'sam.example.json']);
    expect(readFileSync(other, 'utf8')).toBe('{"someone":"else"}');
    const text = readFileSync(join(shared, 'jane.citizen.json'), 'utf8');
    expect(text).not.toMatch(/jane|PC-1|aoisCreated/i);
    const back = decryptActivity(PRIV, 'jane.citizen.json', JSON.parse(text)) as { login: string; totals: { aoisCreated: number }; computer: string };
    expect(back).toMatchObject({ login: 'Jane.Citizen', computer: 'PC-1', totals: { aoisCreated: 1 } });
    // This computer keeps its own plain copy (it cannot read the encrypted one back).
    expect(JSON.parse(readFileSync(join(local, 'activity.json'), 'utf8')).totals.aoisCreated).toBe(1);
  });

  it('without the public key nothing goes to the team folder (no plain text)', async () => {
    const shared = join(tmp(), 'Activity');
    const local = tmp();
    for (const publicKeyPath of [undefined, join(local, 'missing.pem')]) {
      const rec = new ActivityRecorder({ user: 'jane.citizen', localDataDir: local, sharedDir: shared, ...(publicKeyPath ? { publicKeyPath } : {}) });
      rec.beat();
      await rec.flush();
    }
    expect(existsSync(shared)).toBe(false);
    expect(existsSync(join(local, 'activity.json'))).toBe(true);
  });

  it('the Activity folder is beside the shared store, and none without a shared folder', () => {
    const shared = join(tmp(), 'Shared store');
    mkdirSync(shared);
    expect(activityDir({ sharedDataDir: shared, localDataDir: 'x' })).toBe(join(dirname(shared), 'Activity'));
    expect(activityDir({ sharedDataDir: shared, localDataDir: 'x', sharedFolder: { from: 'private', message: 'm' } })).toBeNull();
    expect(activityFile('DOMAIN\\Jane.Citizen')).toBe('domain_jane.citizen.json');
  });
});

describe('installer record', () => {
  it('writes an encrypted install file beside the shared store only with the key', () => {
    const team = tmp();
    const set = join(team, 'Install');
    mkdirSync(join(team, 'Shared store'), { recursive: true });
    mkdirSync(set);
    const installed = { version: '', installStartedAt: '2026-12-07T01:00:00.000Z' };
    expect(recordInstallActivity(set, installed, { login: 'jane.citizen', computer: 'PC-1', version: 'v1' })).toBeNull();
    expect(existsSync(join(team, 'Activity'))).toBe(false);
    writeFileSync(join(set, 'activity-key.pem'), PUB);
    const path = recordInstallActivity(set, installed, { login: 'jane.citizen', computer: 'PC-1', version: 'v1' });
    expect(path).toBe(join(team, 'Activity', 'jane.citizen.install.json'));
    const back = decryptActivity(PRIV, 'jane.citizen.install.json', JSON.parse(readFileSync(path!, 'utf8')));
    expect(back).toMatchObject({ login: 'jane.citizen', computer: 'PC-1', appVersion: 'v1', installStartedAt: installed.installStartedAt, installFinishedAt: null });
  });
});

describe('owner-only screen (server)', { timeout: 30000 }, () => {
  const store = buildFixtureStore();
  const shared = join(dirname(store.sharedDataDir), 'Activity');
  const base: Config = {
    port: 0,
    host: '127.0.0.1',
    tilesDir: join(store.sharedDataDir, 'no-tiles'),
    catalogPath: join(store.sharedDataDir, 'no.json'),
    webDistDir: join(store.sharedDataDir, 'no-dist'),
    ...store,
    activityDir: shared,
    activityPublicKeyPath: keys.publicPath,
    peopleDir: join(dirname(store.sharedDataDir), 'People'),
  };
  const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
  afterAll(async () => {
    for (const a of apps) await a.close();
  });
  const make = async (config: Config, user: string) => {
    const a = await buildApp(config, user);
    apps.push(a);
    return a;
  };

  it('the setting must be enabled and name a login and a key', () => {
    expect(checkViewerSetting({ enabled: true, login: 'jane.citizen', privateKeyPath: 'k.pem' })).toEqual({ login: 'jane.citizen', privateKeyPath: 'k.pem' });
    for (const bad of [undefined, true, { login: 'jane.citizen', privateKeyPath: 'k' }, { enabled: true, privateKeyPath: 'k' }, { enabled: true, login: 'jane.citizen' }]) {
      expect(checkViewerSetting(bad)).toBeNull();
    }
    expect(viewerAllowed({ teamActivityViewer: { login: 'Jane.Citizen', privateKeyPath: 'k' } }, 'jane.citizen')).toBe(true);
    expect(viewerAllowed({ teamActivityViewer: { login: 'jane.citizen', privateKeyPath: 'k' } }, 'sam.example')).toBe(false);
    expect(viewerAllowed({}, 'jane.citizen')).toBe(false);
  });

  it('a coworker copy records its own use (counts) and has no screen', async () => {
    const a = await make(base, 'sam.example');
    expect((await a.inject({ method: 'POST', url: '/api/activity/beat' })).statusCode).toBe(204);
    expect((await a.inject({ method: 'POST', url: '/api/change-requests', payload: { text: 'Bigger labels', attach: false } })).statusCode).toBe(201);
    expect((await a.inject({ method: 'GET', url: '/api/team-activity' })).statusCode).toBe(404);
    expect((await a.inject({ method: 'GET', url: '/api/me' })).json().teamActivity).toBe(false);
    await a.close();
    const back = decryptActivity(PRIV, 'sam.example.json', JSON.parse(readFileSync(join(shared, 'sam.example.json'), 'utf8'))) as { totals: { changeRequests: number } };
    expect(back.totals.changeRequests).toBe(1);
  });

  it('another login with the setting is refused; the named login sees everyone', async () => {
    const viewer = { login: 'jane.citizen', privateKeyPath: keys.privatePath };
    const notMe = await make({ ...base, teamActivityViewer: viewer }, 'sam.example');
    expect((await notMe.inject({ method: 'GET', url: '/api/team-activity' })).statusCode).toBe(404);
    expect((await notMe.inject({ method: 'GET', url: '/api/me' })).json().teamActivity).toBe(false);

    // An install that started and never finished (installer's file only).
    writeFileSync(join(shared, 'pat.example.install.json'), JSON.stringify(encryptActivity(PUB, 'pat.example.install.json', { login: 'pat.example', computer: 'PC-9', installStartedAt: '2026-12-01T00:00:00.000Z', installFinishedAt: null })));
    // A file copied to another person's name does not count as theirs.
    writeFileSync(join(shared, 'lee.example.json'), readFileSync(join(shared, 'sam.example.json')));

    const owner = await make({ ...base, teamActivityViewer: viewer }, 'jane.citizen');
    expect((await owner.inject({ method: 'GET', url: '/api/me' })).json().teamActivity).toBe(true);
    const res = await owner.inject({ method: 'GET', url: '/api/team-activity' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { people: { login: string; status: string; last30: { changeRequests: number } }[]; unreadable: number };
    const by = Object.fromEntries(body.people.map((p) => [p.login, p]));
    expect(by['sam.example']).toMatchObject({ status: 'Active', last30: { changeRequests: 1 } });
    expect(by['pat.example']).toMatchObject({ status: 'Install not finished' });
    expect(by['lee.example']).toBeUndefined();
    expect(body.unreadable).toBe(1);
  });

  it('the screen says plainly when the private key is not on the computer', async () => {
    const owner = await make({ ...base, teamActivityViewer: { login: 'jane.citizen', privateKeyPath: join(keyDir, 'nowhere.pem') } }, 'jane.citizen');
    const res = await owner.inject({ method: 'GET', url: '/api/team-activity' });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('no-key');
  });
});
