// What "How the buffers were worked out" reads from the store: the section's wetlands, the records, the Turbines
// land (buffers, corridors and flocking areas inside the AOI), and "Why this buffer?" for the picked wetland
// (worked out once per wetland list). Preliminary prospecting information only.
import type { MultiPolygon, Polygon } from '@webgis/geometry/land';
import { whyBuffer, type Why } from '@webgis/geometry/wetlandSteps';
import type { EffectiveWetland } from '@webgis/geometry/wetlands';
import type { useStore } from '../state/store';
import { currentRules } from './wetlandActions';
import type { ExplainInput } from './explainMap';

type State = ReturnType<typeof useStore.getState>;

const memo = new WeakMap<object, ExplainInput>();

/** The steps' inputs (the same object while nothing they use has changed). */
export function explainInputOf(s: State): ExplainInput | null {
  const wv = s.wetlands;
  if (!wv) return null;
  const summary = s.turbines && s.turbines.aoiId === wv.aoiId ? s.turbines.land.summary : null;
  const key = summary ?? wv;
  const had = memo.get(key);
  if (had && had.effective === wv.effective && had.breedingRecords === wv.reference.breeding) return had;
  const rule = (k: string) => summary?.rules.find((r) => r.key === k);
  const ex = (summary?.exclusions ?? {}) as Record<string, MultiPolygon | null | undefined>;
  const out: ExplainInput = {
    effective: wv.effective,
    breedingRecords: wv.reference.breeding,
    flocking: wv.reference.flocking,
    corridors: summary?.corridors ?? null,
    wetlandLand: ex.wetlands ?? null,
    flockingLand: ex.brolgaFlocking ?? null,
    wetlandHa: rule('wetlands')?.excludedHa ?? null,
    flockingHa: rule('brolgaFlocking')?.excludedHa ?? null,
    wetlandsOn: currentRules().wetlands.on,
  };
  memo.set(key, out);
  return out;
}

const whyMemo = new WeakMap<readonly EffectiveWetland[], Map<string, Why | null>>();

/** Why the picked wetland has its buffer (null when nothing is picked). */
export function whyOf(s: State, key: string | null): Why | null {
  const wv = s.wetlands;
  if (!wv || !key) return null;
  let byKey = whyMemo.get(wv.effective);
  if (!byKey) whyMemo.set(wv.effective, (byKey = new Map()));
  if (!byKey.has(key)) {
    const boundary = (s.openAoi?.version?.derived?.boundary ?? null) as Polygon | MultiPolygon | null;
    byKey.set(
      key,
      whyBuffer(key, wv.effective, {
        boundary,
        sources: wv.sources,
        records: wv.records,
        plainM: currentRules().wetlands.m ?? 50,
        breedingRecords: wv.reference.breeding,
        now: new Date(),
      }),
    );
  }
  return byKey.get(key)!;
}
