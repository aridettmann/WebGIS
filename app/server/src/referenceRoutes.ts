// GET /api/reference/:layerId?bbox=w,s,e,n -> { layerId, features: [{ id, g, a }] }: a reference layer's features near
// an AOI, read from its source GeoPackage (referenceSources.ts). Nothing is written.
import type { FastifyInstance } from 'fastify';
import { repoRoot } from './config.ts';
import { ID_PATTERN, badRequest } from './errors.ts';
import { ReferenceSources, tilesConfigPath } from './referenceSources.ts';

export function parseBox(value: unknown): [number, number, number, number] {
  const parts = typeof value === 'string' ? value.split(',').map((x) => Number(x.trim())) : [];
  if (parts.length !== 4 || parts.some((v) => !Number.isFinite(v))) throw badRequest('Give the area as bbox=minLon,minLat,maxLon,maxLat.');
  return parts as [number, number, number, number];
}

export function registerReferenceRoutes(app: FastifyInstance, sources?: ReferenceSources, localDir?: string): ReferenceSources {
  sources ??= new ReferenceSources(tilesConfigPath(repoRoot), undefined, localDir);
  app.get<{ Params: { layerId: string }; Querystring: { bbox?: string } }>('/api/reference/:layerId', async (req) => {
    if (!ID_PATTERN.test(req.params.layerId)) throw badRequest('That layer id is not valid.');
    return { layerId: req.params.layerId, features: sources.inBox(req.params.layerId, parseBox(req.query.bbox)) };
  });
  return sources;
}
