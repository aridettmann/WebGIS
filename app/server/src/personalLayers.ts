// Personal layers (owner, 13 Dec 2026: "put that properties in the map in local files, but only display it for
// myself"). Layers that exist only on the computer holding their file: <localDataDir>/personal-layers.json (or the file
// WEBGIS_PERSONAL_LAYERS names). The file, its tiles and glossary entries live outside the repo, so neither git nor
// the coworker package ever carries them; with the file missing nothing shows and nothing errors.
//
// The file:
//   { "tilesDir": "E:/…/tiles",
//     "groups":   [ …catalogue groups to add when a state's catalogue lacks them (optional) ],
//     "layers":   [ …catalogue entries, "source": {"type": "pmtiles", "file": "x.pmtiles", "sourceLayer": "x"} ],
//     "glossary": [ …glossary entries (optional) ] }
// Every state's catalogue gets these layers, for a request from this computer only (loopback). Their tiles are served
// at /personal-tiles/<file>, also to this computer only; the web finds them by "source": {"base": "personal"}.
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';

export const PERSONAL_TILES_PREFIX = '/personal-tiles/';

type Entry = { id?: unknown; source?: Record<string, unknown>; [key: string]: unknown };

export interface PersonalLayers {
  tilesDir: string;
  groups: Entry[];
  layers: Entry[];
  glossary: Entry[];
}

export const personalLayersPath = (config: { localDataDir?: string }): string | null =>
  process.env.WEBGIS_PERSONAL_LAYERS || (config.localDataDir ? join(config.localDataDir, 'personal-layers.json') : null);

const list = (v: unknown): Entry[] => (Array.isArray(v) ? v.filter((x): x is Entry => !!x && typeof x === 'object' && typeof (x as Entry).id === 'string') : []);

/** The personal layers on this computer: null when the file is missing, unreadable or malformed (never an error). */
export async function readPersonalLayers(config: { localDataDir?: string }): Promise<PersonalLayers | null> {
  const path = personalLayersPath(config);
  if (!path || !existsSync(path)) return null;
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    if (typeof raw.tilesDir !== 'string' || !isAbsolute(raw.tilesDir)) return null;
    return { tilesDir: raw.tilesDir, groups: list(raw.groups), layers: list(raw.layers), glossary: list(raw.glossary) };
  } catch {
    return null;
  }
}

/** A tile file name that cannot leave the personal tiles folder. */
export const isPlainFile = (file: string): boolean => /^[\w.-]+$/.test(file) && !file.startsWith('.');

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

type CatalogJson = { groups?: Entry[]; layers?: Entry[]; [k: string]: unknown };

/** A catalogue with the personal layers added after its own (its own win on ids); missing groups are added too. */
export async function withPersonalLayers(catalog: CatalogJson, mine: PersonalLayers): Promise<CatalogJson> {
  const ids = new Set((catalog.layers ?? []).map((l) => l.id));
  const groups = new Set((catalog.groups ?? []).map((g) => g.id));
  const layers = await Promise.all(
    mine.layers
      .filter((l) => !ids.has(l.id))
      .map(async (l) => {
        const file = typeof l.source?.file === 'string' ? basename(l.source.file) : '';
        const built = l.built !== false && isPlainFile(file) && (await isFile(join(mine.tilesDir, file)));
        return { ...l, source: { ...l.source, file, base: 'personal' }, personal: true, built };
      }),
  );
  return {
    ...catalog,
    groups: [...(catalog.groups ?? []), ...mine.groups.filter((g) => !groups.has(g.id))],
    layers: [...(catalog.layers ?? []), ...layers],
  };
}

/** A glossary with the personal entries added (its own win on ids). */
export function withPersonalGlossary<T extends { layers?: { id?: string }[] }>(glossary: T, mine: PersonalLayers): T {
  const ids = new Set((glossary.layers ?? []).map((l) => l.id));
  return { ...glossary, layers: [...(glossary.layers ?? []), ...(mine.glossary.filter((g) => !ids.has(g.id as string)) as { id?: string }[])] };
}
