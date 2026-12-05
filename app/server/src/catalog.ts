import { readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';

interface CatalogLayerFile {
  /** base 'vic': a Victorian tile reused from the main tiles folder (a private state's context layers). */
  source?: { file?: string; base?: string };
  built?: boolean;
}

interface CatalogFile {
  layers?: CatalogLayerFile[];
  [key: string]: unknown;
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * Reads the catalogue on every call (it is small and the tile builder rewrites it)
 * and marks a layer built only if the catalogue says so AND its tile file exists now.
 */
export async function readCatalog(catalogPath: string, tilesDir: string, vicTilesDir?: string): Promise<CatalogFile> {
  const catalog = JSON.parse(await readFile(catalogPath, 'utf8')) as CatalogFile;
  const layers = catalog.layers ?? [];
  await Promise.all(
    layers.map(async (layer) => {
      const file = layer.source?.file;
      // basename() keeps a malformed entry from pointing outside the tiles folder.
      const dir = layer.source?.base === 'vic' && vicTilesDir ? vicTilesDir : tilesDir;
      layer.built = layer.built !== false && !!file && (await isFile(join(dir, basename(file))));
    }),
  );
  return { ...catalog, layers };
}
