// Read-only evidence run: for each AOI's active variation, how large and how quick the land rule answers are for
// the boundary's box grown by each rule's distance (the box the browser asks for). Never writes to the AOI store.
// Usage: node app/server/scripts/landRulesCheck.ts [--top N]
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { INDEXED_RULE_KEYS, RULE_INFO } from '@webgis/geometry/rules';
import { loadConfig } from '../src/config.ts';
import { LandRulesIndex } from '../src/landRulesIndex.ts';

const args = process.argv.slice(2);
const topArg = args.indexOf('--top');
const top = topArg >= 0 ? Number(args[topArg + 1]) : 2;

const config = loadConfig();
const root = join(config.sharedDataDir, 'aois');
const index = new LandRulesIndex(config.landRulesIndexPath);
const read = (path: string): Record<string, any> => JSON.parse(readFileSync(path, 'utf8'));

/** Degrees per metre, roughly, at a latitude (generous: the browser grows its box the same way). */
const grow = (box: number[], m: number): number[] => {
  const lat = (box[1]! + box[3]!) / 2;
  const dLat = m / 110_574;
  const dLon = m / (111_320 * Math.cos((lat * Math.PI) / 180));
  return [box[0]! - dLon, box[1]! - dLat, box[2]! + dLon, box[3]! + dLat];
};

const aois: { name: string; areaHa: number; box: number[] }[] = [];
for (const id of readdirSync(root).sort()) {
  const aoi = read(join(root, id, 'aoi.json'));
  const vdir = join(root, id, 'variations', aoi.activeVariationId, 'versions');
  const latest = readdirSync(vdir).filter((f) => /^\d{4,}\.json$/.test(f)).sort().at(-1)!;
  const derived = read(join(vdir, latest)).derived;
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const b = derived?.boundary;
  const polys = !b ? [] : b.type === 'Polygon' ? [b.coordinates] : b.coordinates;
  for (const poly of polys) for (const ring of poly) for (const [x, y] of ring) {
    box[0] = Math.min(box[0]!, x); box[1] = Math.min(box[1]!, y); box[2] = Math.max(box[2]!, x); box[3] = Math.max(box[3]!, y);
  }
  if (Number.isFinite(box[0])) aois.push({ name: aoi.name, areaHa: derived.areaHa, box });
}
aois.sort((a, b) => b.areaHa - a.areaHa);

for (const a of aois.slice(0, top)) {
  console.log(`\n${a.name}: ${a.areaHa.toFixed(0)} ha`);
  let total = 0;
  for (const key of INDEXED_RULE_KEYS) {
    const m = Math.max(RULE_INFO[key].defaultM, 0) + 50;
    const box = grow(a.box, m) as [number, number, number, number];
    const t0 = performance.now();
    const text = index.inBoxJson(key, box);
    const ms = performance.now() - t0;
    const n = (JSON.parse(text).features as unknown[]).length;
    total += text.length;
    console.log(`  ${key.padEnd(20)} ${String(n).padStart(6)} shapes  ${(text.length / 1e6).toFixed(2).padStart(6)} MB  ${ms.toFixed(0).padStart(5)} ms  (box ${(box[2] - box[0]).toFixed(3)}° × ${(box[3] - box[1]).toFixed(3)}°)`);
  }
  console.log(`  total ${(total / 1e6).toFixed(2)} MB`);
}
