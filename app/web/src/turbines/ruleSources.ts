// Land rule source shapes for the open AOI, from GET /api/land-rules/:key, kept for the session per rule so the
// land can be worked out again (a dwelling checked, a distance changed) without asking the server again. A rule is
// asked again only when the box it needs grows beyond what it already has. Pure apart from the injected fetcher.
import { ruleSourceBox, type MultiPolygon, type Polygon, type RuleSourceFeature } from '@webgis/geometry/land';
import { INDEXED_RULE_KEYS, RULE_INFO, isCategoryRule, ruleDistance, type IndexedRuleKey, type RuleSettings } from '@webgis/geometry/rules';
import { WETLAND_SEARCH_M } from '@webgis/geometry/wetlands';

export type Bbox = [number, number, number, number];

export type RuleFetcher = (key: IndexedRuleKey, box: Bbox) => Promise<{ version: string | null; features: RuleSourceFeature[] }>;

/** Boxes are asked for at least this much past the boundary, so small distance changes reuse what is loaded. */
export const MIN_REACH_M = 1000;

const contains = (outer: Bbox, inner: Bbox): boolean => outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];

/** The box a rule needs for a boundary (its distance, at least MIN_REACH_M), or null without a boundary. */
export function ruleBox(boundary: Polygon | MultiPolygon | null | undefined, rules: RuleSettings, key: IndexedRuleKey): Bbox | null {
  // Wetlands: every wetland within the checking distance (10 km, BROLGA_REACH_M) is listed in Brolga & wetlands.
  const reach = key === 'wetlands' ? WETLAND_SEARCH_M : 0;
  return ruleSourceBox(boundary, Math.max(MIN_REACH_M, reach, ruleDistance(rules, key), RULE_INFO[key].defaultM));
}

export class RuleSourceCache {
  private readonly fetcher: RuleFetcher;
  private readonly loaded = new Map<IndexedRuleKey, { box: Bbox; features: RuleSourceFeature[] }>();
  private readonly inFlight = new Map<IndexedRuleKey, { box: Bbox; job: Promise<RuleSourceFeature[]> }>();
  version: string | null = null;

  constructor(fetcher: RuleFetcher) {
    this.fetcher = fetcher;
  }

  /** The rule's shapes covering the box (possibly more); fetched only when not already covered. */
  async get(key: IndexedRuleKey, box: Bbox): Promise<RuleSourceFeature[]> {
    const have = this.loaded.get(key);
    if (have && contains(have.box, box)) return have.features;
    const pending = this.inFlight.get(key);
    if (pending && contains(pending.box, box)) return pending.job;
    const job = this.fetcher(key, box).then((answer) => {
      this.version = answer.version;
      this.loaded.set(key, { box, features: answer.features });
      return answer.features;
    });
    this.inFlight.set(key, { box, job });
    try {
      return await job;
    } finally {
      if (this.inFlight.get(key)?.job === job) this.inFlight.delete(key);
    }
  }

  /** Shapes already loaded for a box, without fetching (undefined when not covered yet). */
  known(key: IndexedRuleKey, box: Bbox): RuleSourceFeature[] | undefined {
    const have = this.loaded.get(key);
    return have && contains(have.box, box) ? have.features : undefined;
  }
}

/**
 * Loads every indexed rule's shapes for a boundary. `onRule` is called as each arrives (so the land can start
 * with what is there); a rule that fails is reported through `onError` and left out.
 */
export async function loadRuleSources(
  cache: RuleSourceCache,
  boundary: Polygon | MultiPolygon | null | undefined,
  rules: RuleSettings,
  onRule: (key: IndexedRuleKey, features: RuleSourceFeature[]) => void,
  onError: (key: IndexedRuleKey, error: unknown) => void = () => undefined,
): Promise<void> {
  await Promise.all(
    INDEXED_RULE_KEYS.map(async (key) => {
      // Category rules read big sources (native vegetation is 2 GB): only while they are on.
      if (isCategoryRule(key) && !rules[key].on) return;
      const box = ruleBox(boundary, rules, key);
      if (!box) return;
      try {
        onRule(key, await cache.get(key, box));
      } catch (error) {
        onError(key, error);
      }
    }),
  );
}
