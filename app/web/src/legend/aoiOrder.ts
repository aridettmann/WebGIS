// Category legends for an open AOI (owner, 23 Nov 2026: "make the most relevant / prolific on the wind farm on the top
// of the list"): each row shows how much of it is on the AOI and the rows go most first; rows with nothing on the AOI
// fold under one "+ N others not on this AOI". Native vegetation keeps its conservation-status headings in the fixed
// order of concern (Endangered, Vulnerable, Depleted, Rare, Least Concern, then the rest) with each heading's total,
// ordered by area only within a heading; "Endangered" always shows, as "none on this AOI" when there is none. The home
// map keeps the catalogue order. Pure, so it can be tested. Preliminary prospecting information only.
import { HIDE, STATUS_ORDER, statusRank } from './communities';
import type { Category } from '../catalog/types';
import { legendKey, type LegendRow, type LegendSection } from './legend';

/** Hectares on the AOI by category value (as a string), and by community key (native vegetation). */
export interface AoiAmounts {
  byValue: ReadonlyMap<string, number>;
  byCommunity?: ReadonlyMap<string, number>;
}

export interface AoiLegendSection extends LegendSection {
  /** Rows with nothing on the AOI (shown only when the fold is opened). */
  others: LegendRow[];
  /** Headings shown with nothing under them ("Endangered · none on this AOI"). */
  emptyHeadings: string[];
}

/** "212 ha", "4.5 ha", "<0.1 ha". */
export function haText(ha: number): string {
  if (ha < 0.05) return '<0.1 ha';
  return `${ha < 10 ? ha.toLocaleString('en-AU', { maximumFractionDigits: 1 }) : Math.round(ha).toLocaleString('en-AU')} ha`;
}

const amountOf = (row: LegendRow, a: AoiAmounts): number | null => {
  const v = row.value;
  if (v === undefined) return null;
  if (typeof v === 'string' && v.startsWith(HIDE)) return a.byCommunity?.get(v.slice(HIDE.length)) ?? 0;
  return a.byValue.get(String(v)) ?? 0;
};

const ENDANGERED = STATUS_ORDER[0]!;

/**
 * The section reordered for the AOI (`statusHeadings`: native vegetation's fixed conservation-status order). The rows
 * come from what is in view; `catalogue` adds the categories on the AOI that are out of view, so none is missed.
 */
export function orderForAoi(section: LegendSection, a: AoiAmounts, statusHeadings = false, catalogue: readonly Category[] = []): AoiLegendSection {
  const grouped = section.rows.some((r) => r.group !== undefined);
  const listed = new Set(section.rows.map((r) => r.value));
  const missing: LegendRow[] = grouped
    ? []
    : catalogue
        .filter((c) => !listed.has(c.value) && (a.byValue.get(String(c.value)) ?? 0) > 0)
        .map((c) => ({ key: legendKey(section.layerId, c.value), layerId: section.layerId, label: c.label, color: c.color, value: c.value }));
  const all = [...section.rows, ...missing];
  const fixed = all.filter((r) => amountOf(r, a) === null); // "Other", ringed points: as they were, at the end
  const measured = all.filter((r) => amountOf(r, a) !== null).map((r) => ({ r, ha: amountOf(r, a)! }));
  const on = measured.filter((x) => x.ha > 0);
  const others = measured.filter((x) => x.ha <= 0).map((x) => x.r);
  const withHa = (x: { r: LegendRow; ha: number }): LegendRow => ({ ...x.r, label: `${x.r.label} · ${haText(x.ha)}` });
  const emptyHeadings: string[] = [];
  let rows: LegendRow[];
  if (statusHeadings && grouped) {
    // Communities under their status: headings in the fixed order with their totals, area order within each.
    const totals = new Map<string, number>();
    // A heading's total is the whole status on the AOI (communities out of view included), as the section says it.
    for (const x of on) totals.set(String(x.r.groupValue), a.byValue.get(String(x.r.groupValue)) ?? (totals.get(String(x.r.groupValue)) ?? 0) + x.ha);
    on.sort((p, q) => statusRank(String(p.r.groupValue)) - statusRank(String(q.r.groupValue)) || q.ha - p.ha || p.r.label.localeCompare(q.r.label));
    rows = on.map((x) => ({ ...withHa(x), group: `${x.r.group} · ${haText(totals.get(String(x.r.groupValue))!)}` }));
    if (!((a.byValue.get(ENDANGERED) ?? 0) > 0)) emptyHeadings.push(`${ENDANGERED} · none on this AOI`);
    else if (!totals.has(ENDANGERED)) emptyHeadings.push(`${ENDANGERED} · ${haText(a.byValue.get(ENDANGERED)!)} (not in view; zoom to the AOI for the communities)`);
  } else if (statusHeadings) {
    // Zoomed out: one row per status, in the fixed order.
    on.sort((p, q) => statusRank(String(p.r.value)) - statusRank(String(q.r.value)));
    rows = on.map(withHa);
    if (!on.some((x) => x.r.value === ENDANGERED)) emptyHeadings.push(`${ENDANGERED} · none on this AOI`); // status rows cover the whole AOI
  } else {
    on.sort((p, q) => q.ha - p.ha || p.r.label.localeCompare(q.r.label));
    rows = on.map(withHa);
  }
  return { ...section, rows: [...rows, ...fixed], others, emptyHeadings };
}

/** "+ 3 others not on this AOI". */
export const othersWords = (n: number): string => `+ ${n.toLocaleString('en-AU')} other${n === 1 ? '' : 's'} not on this AOI`;
