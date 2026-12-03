// Global Wind Atlas wind roses (docs/decisions.md, 21 Nov 2026: approved outside service, host globalwindatlas.info).
// POST /api/aois/:id/variations/:vid/wind/atlas -> one request for the 150 m frequency rose at one point inside the AOI
// (the saved sample point if there is one, else a representative interior point); the raw answer is kept with its
// checksum, the request point and the capture time under the cache folder; the rose is saved in `settings.wind`
// (a new version). Only the coordinate (and the ~3 km square around it, derived from it) is sent; a generic client
// name; no account, key or personal detail. Refusals (403, 429, an HTML or challenge page) stop and say so.
// OFF unless `outside.globalWindAtlas` is true in webgis.config.json.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { groupOutline } from '@webgis/geometry/land';
import { normaliseWind } from '@webgis/geometry/turbines';
import { dominantFrom, gwaRequest, roseFromGwa } from '@webgis/geometry/wind';
import type { MultiPolygon, Polygon } from '@webgis/geometry/dwellings';
import type { AoiStore } from '../aoiStore.ts';
import { ApiError, checkId } from '../errors.ts';
import type { LayoutSaver } from '../layoutSaving.ts';

export const CLIENT_NAME = 'web-gis-prospecting/1.0';
export type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

export interface AtlasDeps {
  enabled: boolean;
  store: AoiStore;
  saver: LayoutSaver;
  cacheDir: string;
  fetcher?: Fetcher;
}

/** The point the rose is asked for: the saved sample point, else a point well inside the AOI. */
export function atlasPoint(boundary: Polygon | MultiPolygon | null | undefined, saved: [number, number] | null | undefined): [number, number] | null {
  if (saved) return saved;
  if (!boundary) return null;
  const { label } = groupOutline([boundary], 0);
  return label ? [Math.round(label[0] * 1e6) / 1e6, Math.round(label[1] * 1e6) / 1e6] : null;
}

export function registerAtlasRoutes(app: FastifyInstance, deps: AtlasDeps): void {
  const fetcher: Fetcher = deps.fetcher ?? ((url, init) => fetch(url, init));
  app.post<{ Params: { id: string; vid: string } }>('/api/aois/:id/variations/:vid/wind/atlas', async (req) => {
    if (!deps.enabled)
      throw new ApiError(503, 'not-enabled', 'Global Wind Atlas requests are switched off on this computer (set "outside": { "globalWindAtlas": true } in webgis.config.json).');
    const id = checkId(req.params.id, 'AOI');
    const vid = checkId(req.params.vid, 'variation');
    const version = (await deps.store.version(id, vid, 'latest')) as unknown as { derived?: { boundary?: Polygon | MultiPolygon }; settings?: { wind?: unknown } };
    const wind = normaliseWind(version.settings?.wind);
    const point = atlasPoint(version.derived?.boundary, wind.rose?.samplePoint ?? null);
    if (!point) throw new ApiError(422, 'no-boundary', 'This AOI has no outline yet, so there is no point to ask for.');
    const request = gwaRequest(point[0], point[1], 150);
    // What goes on the wire is the height and the sample square only, as the service expects; the point is kept in our own record.
    const wire = { height: request.body.height, coord: request.body.coord };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    let status = 0;
    let text = '';
    let type = '';
    try {
      const res = await fetcher(request.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': CLIENT_NAME }, body: JSON.stringify(wire), signal: controller.signal });
      status = res.status;
      type = res.headers.get('content-type') ?? '';
      text = await res.text();
    } catch (error) {
      throw new ApiError(502, 'unreachable', `Global Wind Atlas could not be reached (${(error as Error).name === 'AbortError' ? 'no answer within 45 s' : 'network error'}). Try again later.`);
    } finally {
      clearTimeout(timer);
    }
    const capturedAt = new Date().toISOString();
    const sha256 = createHash('sha256').update(text).digest('hex');
    // Keep the raw answer whatever it was (for checking), named by its checksum.
    const file = join(deps.cacheDir, 'gwa', `${capturedAt.slice(0, 10)}_${sha256.slice(0, 16)}.json`);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ host: 'globalwindatlas.info', url: request.url, request: wire, point, capturedAt, status, contentType: type, sha256, body: text.slice(0, 2_000_000) }, null, 1));
    if (status === 403 || status === 429 || /text\/html/i.test(type) || /captcha|challenge/i.test(text.slice(0, 2000)))
      throw new ApiError(502, 'refused', `Global Wind Atlas refused the request (answer ${status}${/text\/html/i.test(type) ? ', a web page instead of data' : ''}). Nothing more was tried.`);
    if (status < 200 || status >= 300) throw new ApiError(502, 'bad-answer', `Global Wind Atlas answered ${status}. Try again later.`);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new ApiError(502, 'bad-answer', 'Global Wind Atlas sent something that is not readable data.');
    }
    const rose = roseFromGwa(json, point, capturedAt);
    if ('error' in rose) throw new ApiError(502, 'bad-answer', rose.error);
    const top = dominantFrom(rose.sectors);
    // A direction typed by hand stays; the rose is stored beside it ("Atlas says … — use it").
    const next = wind.source === 'manual' ? { fromDeg: wind.fromDeg, source: 'manual', rose } : { fromDeg: top ?? wind.fromDeg, source: top === null ? wind.source : 'gwa', rose };
    const saved = await deps.saver.saveWind(id, vid, next);
    return { ...saved, rose, dominant: top, kept: wind.source === 'manual', cached: file.slice(deps.cacheDir.length + 1) };
  });
}
