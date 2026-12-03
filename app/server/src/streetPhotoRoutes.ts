// Street photos (Mapillary; owner, 26 Nov 2026: "lets try this"): the owner's own free Mapillary client token, kept on
// THIS computer only (<localDataDir>/mapillary.json; not in the shared folder, git or the coworker install).
//   GET    /api/street-photos/token  -> { token: string | null }   (the browser puts it in Mapillary's own URLs)
//   PUT    /api/street-photos/token  { token }   -> { token }      (a client token: "MLY|<digits>|<hex>")
//   DELETE /api/street-photos/token  -> { token: null }
// The server itself makes no request to Mapillary: the page asks Mapillary for photo spots and photos only while the
// owner has "Street photos" ticked. The token is never logged. Preliminary prospecting information only.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Config } from './config.ts';
import { badRequest } from './errors.ts';

export const MAPILLARY_FILE = 'mapillary.json';
const TOKEN = /^MLY\|\d{5,25}\|[0-9a-f]{20,64}$/;

export const isMapillaryToken = (t: unknown): t is string => typeof t === 'string' && TOKEN.test(t.trim());

export function registerStreetPhotoRoutes(app: FastifyInstance, config: Config): void {
  const path = join(config.localDataDir, MAPILLARY_FILE);
  const read = async (): Promise<string | null> => {
    try {
      const t = (JSON.parse(await readFile(path, 'utf8')) as { token?: unknown }).token;
      return isMapillaryToken(t) ? t.trim() : null;
    } catch {
      return null;
    }
  };
  app.get('/api/street-photos/token', async () => ({ token: await read() }));
  app.put<{ Body: { token?: unknown } }>('/api/street-photos/token', async (req) => {
    const t = req.body?.token;
    if (!isMapillaryToken(t)) throw badRequest('That does not look like a Mapillary client token (it starts with MLY|).');
    await mkdir(config.localDataDir, { recursive: true });
    await writeFile(path, JSON.stringify({ token: t.trim(), saved: new Date().toISOString() }), 'utf8');
    return { token: t.trim() };
  });
  app.delete('/api/street-photos/token', async () => {
    await rm(path, { force: true });
    return { token: null };
  });
}
