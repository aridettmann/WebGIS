// Read-only evidence run: recomputes every migrated AOI's active variation with @webgis/geometry and
// compares it with the old app's saved area. Never writes to the AOI store.
// Usage: node app/server/scripts/geometryCheck.ts [out.md] [--clicks N]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GEOMETRY_VERSION, LayoutSession, areaHa, deriveLayout, type Derived } from '@webgis/geometry';
import { loadConfig } from '../src/config.ts';
import { LandIndex } from '../src/landIndex.ts';
import { resolvePieces } from '../src/layoutPieces.ts';
import { isValidMultiPolygon } from '../src/validity.ts';

const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith('--') && !/^\d+$/.test(a));
const clicksArg = args.indexOf('--clicks');
const maxClicks = clicksArg >= 0 ? Number(args[clicksArg + 1]) : 10;

const config = loadConfig();
const root = join(config.sharedDataDir, 'aois');
const land = new LandIndex(config.landIndexPath);
const read = (path: string): Record<string, any> => JSON.parse(readFileSync(path, 'utf8'));
const ms = (t0: number): number => performance.now() - t0;
const fmt = (n: number, d = 4): string => n.toFixed(d);

interface Row {
  name: string;
  id: string;
  pieces: number;
  gap: number;
  saved: number;
  computed: number;
  bridgeHa: number;
  valid: string;
  deriveMs: number;
  clicks: string;
  notes: string[];
}

const rows: Row[] = [];
const clickTimes: { name: string; n: number; gap: number; cold: number[]; remove: number[]; undo: number[] }[] = [];

for (const id of readdirSync(root).sort()) {
  const aoi = read(join(root, id, 'aoi.json'));
  const vdir = join(root, id, 'variations', aoi.activeVariationId, 'versions');
  const latest = readdirSync(vdir).filter((f) => /^\d{4,}\.json$/.test(f)).sort().at(-1)!;
  const version = read(join(vdir, latest));
  const resolved = resolvePieces(version.pieces, land);
  const gap = version.settings.gapJoinM;
  const notes: string[] = [];
  if (resolved.missing.length) notes.push(`${resolved.missing.length} pfi(s) missing from the index`);
  if (resolved.skippedKinds.length) notes.push(`skipped kinds: ${resolved.skippedKinds.join(', ')}`);

  const t0 = performance.now();
  const derived: Derived = deriveLayout(resolved.pieces, { gapJoinM: gap });
  const deriveMs = ms(t0);
  if (derived.repaired.length) {
    notes.push(`repaired ${derived.repaired.length} invalid piece(s) on a copy (area change ${derived.repaired.map((r) => fmt(r.areaChangeM2, 1)).join(', ')} m²)`);
  }
  const bridgeHa = derived.bridges ? areaHa(derived.bridges) : 0;
  const reopenM2 = derived.boundary ? Math.abs(areaHa(derived.boundary) - derived.areaHa) * 10_000 : 0;
  if (reopenM2 > 0.01) notes.push(`area recomputed from the saved lon/lat boundary differs by ${fmt(reopenM2, 4)} m²`);

  // Clicks, as the editor makes them. For each sampled whole property p: a session holding every other
  // piece (untimed), then (1) add p for the first time (cold: its bridges are new), (2) remove p,
  // (3) add p again (undo: cached). Checks add-then-remove equality and equality with deriveLayout.
  const props = resolved.pieces.filter((p) => p.whole);
  const step = Math.max(1, Math.floor(props.length / maxClicks));
  const cold: number[] = [];
  const remove: number[] = [];
  const undo: number[] = [];
  let worstM2 = 0;
  let sameAsDerive = true;
  let addRemoveExact = true;
  for (let i = 0; i < props.length && cold.length < maxClicks; i += step) {
    const p = props[i]!;
    const session = new LayoutSession({ gapJoinM: gap });
    const without = session.set(resolved.pieces.filter((x) => x.key !== p.key));
    let t = performance.now();
    const added = session.add(p);
    cold.push(ms(t));
    t = performance.now();
    const removed = session.remove(p.key);
    remove.push(ms(t));
    t = performance.now();
    const back = session.add(p);
    undo.push(ms(t));
    if (JSON.stringify(added) !== JSON.stringify(derived) || JSON.stringify(back) !== JSON.stringify(derived)) sameAsDerive = false;
    if (JSON.stringify(removed) !== JSON.stringify(without)) addRemoveExact = false;
    worstM2 = Math.max(worstM2, Math.abs(removed.areaHa - without.areaHa) * 10_000);
  }
  if (cold.length) clickTimes.push({ name: aoi.name, n: resolved.pieces.length, gap, cold, remove, undo });
  if (cold.length && !sameAsDerive) notes.push('a session result differed from deriveLayout');

  rows.push({
    name: aoi.name,
    id,
    pieces: resolved.pieces.length,
    gap,
    saved: version.derived.areaHa,
    computed: derived.areaHa,
    bridgeHa,
    valid: derived.boundary ? (isValidMultiPolygon(derived.boundary) ? 'yes' : 'NO') : 'empty',
    deriveMs,
    clicks: cold.length
      ? `${cold.length}: add→remove exact ${addRemoveExact ? 'yes' : 'NO'} (max ${fmt(worstM2, 4)} m²), = deriveLayout ${sameAsDerive ? 'yes' : 'NO'}`
      : '—',
    notes,
  });
  console.error(`${aoi.name}: ${fmt(derived.areaHa)} ha vs ${version.derived.areaHa} in ${deriveMs.toFixed(0)} ms`);
}

const stats = (xs: number[]): string => {
  const s = [...xs].sort((a, b) => a - b);
  const median = s[Math.floor(s.length / 2)] ?? 0;
  return `median ${median.toFixed(0)} ms, max ${(s.at(-1) ?? 0).toFixed(0)} ms`;
};

const lines: string[] = [];
lines.push('# Geometry check on the migrated AOIs');
lines.push('');
lines.push(`Generated by \`node app/server/scripts/geometryCheck.ts\` on ${new Date().toISOString().slice(0, 10)} with \`geometry@${GEOMETRY_VERSION}\`.`);
lines.push('Read-only: each AOI\'s active variation, latest version; pieces resolved from the land index');
lines.push(`(\`${land.meta().properties_version ?? 'unknown'}\`); \`deriveLayout\` run with the version's own \`settings.gapJoinM\`.`);
lines.push('"Saved" is the old app\'s boundary area as migrated (`derived.by = migrated-legacy`). Areas in EPSG:7855.');
lines.push('Preliminary prospecting information only. Timings are on this computer (Node, single thread).');
lines.push('');
lines.push('| AOI | id | pieces | gap m | saved ha | computed ha | diff ha | bridges ha | valid | derive ms | clicks (session) |');
lines.push('|---|---|---:|---:|---:|---:|---:|---:|---|---:|---|');
for (const r of rows) {
  lines.push(
    `| ${r.name} | ${r.id} | ${r.pieces} | ${r.gap} | ${fmt(r.saved)} | ${fmt(r.computed)} | ${fmt(r.computed - r.saved)} | ${fmt(r.bridgeHa)} | ${r.valid} | ${r.deriveMs.toFixed(0)} | ${r.clicks} |`,
  );
}
lines.push('');
lines.push('## Notes per AOI');
lines.push('');
for (const r of rows) if (r.notes.length) lines.push(`- **${r.name}** (${r.id}): ${r.notes.join('; ')}.`);
lines.push('');
lines.push('## Per-click timings (LayoutSession)');
lines.push('');
lines.push('"First add" is a property the session has never seen (its bridges are computed then); "remove" and');
lines.push('"undo add" reuse cached work. Each figure covers the whole click: bridges, union, cleaning, output.');
lines.push('');
lines.push('| AOI | pieces | gap m | first add | remove | undo add |');
lines.push('|---|---:|---:|---|---|---|');
for (const c of clickTimes) lines.push(`| ${c.name} | ${c.n} | ${c.gap} | ${stats(c.cold)} | ${stats(c.remove)} | ${stats(c.undo)} |`);
lines.push('');

const text = lines.join('\n');
if (out) writeFileSync(out, text, 'utf8');
else console.log(text);
