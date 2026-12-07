// People and AOI owners (owner, 7 Dec 2026): "What's your name?" once per computer, an owner for every AOI, and the
// AOIs list grouped by state with the owner's name on each row.
//
//   <localDataDir>/me.json              this install's person: { schema, name, savedAt } (this computer only)
//   <People folder>/<login>.json        { schema, login, name, updatedAt }: one small file per person, written only by
//                                       that person's own copy, so two computers never write the same file
//
// The People folder sits beside the shared store, as "Change requests" does (changeRequests.ts): "<team folder>/People"
// when a shared folder is in use, otherwise <localDataDir>/people. It never holds AOI data, and nothing here is ever
// written inside an AOI's folder.
//
// An AOI's owner (aoi.json `owner`): { name, login, at, by } once someone has chosen one. Without it (every AOI made
// before 7 Dec 2026) the owner is the person who created it: aoi.json `createdBy` (the same Windows login as its first
// version's `savedBy`), read only, never written back. A login is shown as the name that person gave, or until then
// in a readable form ("jane.citizen" -> "Jane Citizen"). The old app's migrated AOIs (createdBy "migrated") belong
// to the person named in this computer's webgis.config.json `migratedAoiOwner` (owner's answer, 7 Dec 2026; kept
// out of git so no personal details are in the code), else nobody ("No owner yet").
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Config } from './config.ts';
import { badRequest } from './errors.ts';
import { readJson, writeJsonAtomic } from './files.ts';

export const MAX_PERSON_NAME = 80;
/** Logins that are not a person (migration, a server that could not read the account name). */
const NOT_A_PERSON = new Set(['migrated', 'unknown', '']);

export interface Person {
  login: string;
  name: string;
}

/** Login -> name, keys lower case (Windows logins ignore case). */
export type PeopleMap = Map<string, string>;

/** The resolved owner the list and the AOI view show. `set`: someone chose it (false: it is the creator). */
export interface OwnerView {
  name: string | null;
  login: string | null;
  set: boolean;
  at?: string;
  by?: string;
  byName?: string;
}

/** A name as typed: trimmed, inner spaces squeezed; a 400 when empty, too long or holding control characters. */
export function cleanPersonName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw badRequest('Please type a name.');
  if (name.length > MAX_PERSON_NAME) throw badRequest(`That name is too long (${MAX_PERSON_NAME} characters at most).`);
  if (/[\u0000-\u001f\u007f]/.test(name)) throw badRequest('That name has characters that cannot be saved.');
  return name;
}

/** A Windows login, or null for one that is not a person. */
export function personLogin(login: unknown): string | null {
  if (typeof login !== 'string') return null;
  const l = login.trim();
  return NOT_A_PERSON.has(l.toLowerCase()) ? null : l;
}

/**
 * A login in readable form until its person gives their name: "DOMAIN\jane.citizen_abc" -> "Jane Citizen". A short
 * suffix after "_" is dropped only from a dotted login (a company suffix); "jsmith" stays "Jsmith".
 */
export function readableLogin(login: string): string {
  let s = login.trim().replace(/^.*\\/, '');
  if (s.includes('.')) s = s.replace(/_[a-z0-9]{1,4}$/i, '');
  const words = s.split(/[._-]+/).filter(Boolean);
  if (words.length === 0) return login.trim();
  return words.map((w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

/** The name to show for a login: the person's own name when known, else the readable login; null for no person. */
export function nameForLogin(login: unknown, people: PeopleMap): string | null {
  const l = personLogin(login);
  if (!l) return null;
  return people.get(l.toLowerCase()) ?? readableLogin(l);
}

/** Who the old app's migrated AOIs belong to (config `migratedAoiOwner`), or null for "No owner yet". */
export interface MigratedOwner {
  name: string;
  login: string;
}

/** A `migratedAoiOwner` setting as read from webgis.config.json, or null when missing or unreadable. Pure. */
export function checkMigratedOwner(raw: unknown): MigratedOwner | null {
  if (!isObject(raw)) return null;
  let name: string;
  try {
    name = cleanPersonName(raw.name);
  } catch {
    return null; // no usable name: the setting is ignored (a bad config never stops the server)
  }
  const login = personLogin(raw.login);
  return name && login ? { name, login } : null;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The owner of an AOI: the one chosen (aoi.json `owner`), else its creator (`createdBy`, or `firstSavedBy` for an
 * aoi.json without one). Pure.
 */
export function resolveOwner(
  aoi: { owner?: unknown; createdBy?: unknown },
  people: PeopleMap,
  firstSavedBy?: unknown,
  migratedOwner: MigratedOwner | null = null,
): OwnerView {
  const o = aoi.owner;
  if (isObject(o) && (typeof o.name === 'string' || typeof o.login === 'string')) {
    const login = personLogin(o.login);
    const stored = typeof o.name === 'string' && o.name.trim() ? o.name.trim() : null;
    return {
      name: (login ? people.get(login.toLowerCase()) : undefined) ?? stored ?? (login ? readableLogin(login) : null),
      login,
      set: true,
      ...(typeof o.at === 'string' ? { at: o.at } : {}),
      ...(typeof o.by === 'string' ? { by: o.by, byName: nameForLogin(o.by, people) ?? o.by } : {}),
    };
  }
  if (typeof aoi.createdBy === 'string' && aoi.createdBy.trim().toLowerCase() === 'migrated') {
    // The old app's AOIs: the person this computer's config names (owner, 7 Dec 2026), worked out when read, never
    // written back, changeable with the Owner dropdown; without the setting, nobody ("No owner yet").
    if (!migratedOwner) return { name: null, login: null, set: false };
    return { name: people.get(migratedOwner.login.toLowerCase()) ?? migratedOwner.name, login: migratedOwner.login, set: false };
  }
  const creator = personLogin(aoi.createdBy) ?? (aoi.createdBy === undefined ? personLogin(firstSavedBy) : null);
  return { name: creator ? nameForLogin(creator, people) : null, login: creator, set: false };
}

/** The People folder: beside the shared store when one is in use, else this computer's own (as changeRequestsDir). */
export function peopleDir(config: Pick<Config, 'sharedDataDir' | 'localDataDir' | 'sharedFolder'> & { peopleDir?: string }): string {
  if (config.peopleDir) return config.peopleDir;
  let sharedThere = false;
  try {
    sharedThere = existsSync(config.sharedDataDir) && statSync(config.sharedDataDir).isDirectory();
  } catch {
    sharedThere = false;
  }
  if (config.sharedFolder?.from === 'private' || !sharedThere) return join(config.localDataDir, 'people');
  return join(dirname(config.sharedDataDir), 'People');
}

/** A person's file name: the login in lower case, anything unusual replaced. */
export const personFile = (login: string): string => `${login.toLowerCase().replace(/[^a-z0-9._-]/g, '_')}.json`;

/** Everyone who has given their name (unreadable or half-synced files are skipped). */
export async function readPeople(dir: string): Promise<Person[]> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((f) => f.endsWith('.json') && !f.startsWith('.'));
  } catch {
    return [];
  }
  const out: Person[] = [];
  for (const f of names) {
    try {
      const p = await readJson<{ login?: unknown; name?: unknown }>(join(dir, f));
      const login = personLogin(p.login);
      if (login && typeof p.name === 'string' && p.name.trim() && !out.some((o) => o.login.toLowerCase() === login.toLowerCase())) {
        out.push({ login, name: p.name.trim().slice(0, MAX_PERSON_NAME) });
      }
    } catch {
      // half-written or arriving from the shared folder: skipped this time
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'en-AU'));
}

export const peopleMap = (people: readonly Person[]): PeopleMap => new Map(people.map((p) => [p.login.toLowerCase(), p.name]));

/** <localDataDir>/me.json */
export const mePath = (localDataDir: string): string => join(localDataDir, 'me.json');

const meCache = new Map<string, { stamp: string; name: string | null }>();

/** This install's person's name (me.json), read synchronously and cached until the file changes; null when none. */
export function myNameSync(localDataDir: string): string | null {
  const path = mePath(localDataDir);
  try {
    const st = statSync(path);
    const stamp = `${st.mtimeMs}:${st.size}`;
    const hit = meCache.get(path);
    if (hit && hit.stamp === stamp) return hit.name;
    const raw = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, '')) as { name?: unknown };
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, MAX_PERSON_NAME) : null;
    meCache.set(path, { stamp, name });
    return name;
  } catch {
    return null;
  }
}

type PeopleConfig = Pick<Config, 'sharedDataDir' | 'localDataDir' | 'sharedFolder'> & { peopleDir?: string };

/** GET/PUT /api/me's name, and GET /api/people. `/api/me` itself stays in aoiRoutes.ts (it calls meAnswer). */
export async function meAnswer(config: PeopleConfig, user: string): Promise<{ user: string; name: string | null; readable: string }> {
  let name = myNameSync(config.localDataDir);
  // A new install on a computer whose person already gave their name (their People file): use it, no question.
  if (!name) name = peopleMap(await readPeople(peopleDir(config))).get(user.toLowerCase()) ?? null;
  return { user, name, readable: readableLogin(user) };
}

export function registerPeopleRoutes(app: FastifyInstance, config: PeopleConfig, user: string, now: () => Date = () => new Date()): void {
  // "What's your name?": saved for this install (me.json) and in the People folder so other copies show it.
  app.put<{ Body: { name?: unknown } | null }>('/api/me', async (req) => {
    const name = cleanPersonName(req.body?.name);
    const at = now().toISOString();
    await mkdir(config.localDataDir, { recursive: true });
    await writeJsonAtomic(mePath(config.localDataDir), { schema: 1, name, savedAt: at });
    let shared = true;
    const login = personLogin(user);
    if (login) {
      try {
        const dir = peopleDir(config);
        await mkdir(dir, { recursive: true });
        await writeJsonAtomic(join(dir, personFile(login)), { schema: 1, login, name, updatedAt: at });
      } catch (error) {
        shared = false;
        console.error('people: the name was saved on this computer only', error);
      }
    }
    return { user, name, readable: readableLogin(user), ...(shared ? {} : { warning: 'Saved on this computer. The team folder could not be written just now, so other people will see your Windows name until it can.' }) };
  });

  app.get('/api/people', async () => ({ people: await readPeople(peopleDir(config)) }));
}
