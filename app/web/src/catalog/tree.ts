// The layer tree: nested groups and layers, and the list order that is also the draw order.
import type { Catalog, CatalogLayer, LayerKind } from './types';

/** A tree node key: `g:<group id>` or `l:<layer id>` (groups and layers may share ids). */
export type NodeKey = `g:${string}` | `l:${string}`;

/** Parent key of root-level nodes. */
export const ROOT = '';

export const groupKey = (id: string): NodeKey => `g:${id}`;
export const layerKey = (id: string): NodeKey => `l:${id}`;
export const isGroupKey = (key: NodeKey): boolean => key.startsWith('g:');
export const idOf = (key: NodeKey): string => key.slice(2);

/** Saved list order: for each parent (group id, or ROOT), its children top to bottom. */
export interface TreeOrder {
  children: Record<string, NodeKey[]>;
}

/** The pre-nesting saved shape, still found in people's browsers. */
interface FlatOrder {
  groups: string[];
  layers: Record<string, string[]>;
}

// Points above lines above fills above rasters when the catalogue gives no order.
const KIND_RANK: Record<LayerKind, number> = { circle: 0, line: 1, fill: 2, raster: 3 };

interface Sortable {
  key: NodeKey;
  order: number;
  rank: number;
  name: string;
}

/** Parent group of each group, with unknown or missing parents treated as the root. */
export function groupParents(catalog: Catalog): Map<string, string> {
  const ids = new Set(catalog.groups.map((g) => g.id));
  return new Map(catalog.groups.map((g) => [g.id, g.parent && ids.has(g.parent) && g.parent !== g.id ? g.parent : ROOT]));
}

export function layerParent(layer: CatalogLayer, parents: Map<string, string>): string {
  return layer.group && parents.has(layer.group) ? layer.group : ROOT;
}

/** Group ids from a layer's (or group's) parent up to the root. */
export function ancestors(parent: string, parents: Map<string, string>): string[] {
  const chain: string[] = [];
  for (let g = parent; g !== ROOT && !chain.includes(g); g = parents.get(g) ?? ROOT) chain.push(g);
  return chain;
}

/** Catalogue order: within one parent, sub-groups and layers share one ordering (lower = higher). */
export function defaultOrder(catalog: Catalog): TreeOrder {
  const parents = groupParents(catalog);
  const byParent = new Map<string, Sortable[]>();
  const add = (parent: string, item: Sortable): void => {
    byParent.set(parent, [...(byParent.get(parent) ?? []), item]);
  };
  for (const g of catalog.groups) add(parents.get(g.id)!, { key: groupKey(g.id), order: g.order, rank: -1, name: g.name });
  for (const l of catalog.layers) {
    add(layerParent(l, parents), { key: layerKey(l.id), order: l.order ?? Infinity, rank: KIND_RANK[l.kind], name: l.name });
  }
  const children: Record<string, NodeKey[]> = {};
  for (const [parent, items] of byParent) {
    children[parent] = items
      .sort((a, b) => a.order - b.order || a.rank - b.rank || a.name.localeCompare(b.name))
      .map((i) => i.key);
  }
  return { children };
}

/**
 * Keeps the saved order of ids that still exist; ids new to the list are inserted
 * after their nearest predecessor in the default order.
 */
export function mergeIds<T extends string>(saved: readonly T[] | undefined, defaults: readonly T[]): T[] {
  if (!saved) return [...defaults];
  const known = new Set(defaults);
  const result = saved.filter((id) => known.has(id));
  defaults.forEach((id, index) => {
    if (result.includes(id)) return;
    const before = defaults.slice(0, index).reverse().find((prev) => result.includes(prev));
    result.splice(before === undefined ? 0 : result.indexOf(before) + 1, 0, id);
  });
  return result;
}

/** Saved order merged onto the catalogue's; tolerates the older flat saved shape and junk. */
export function mergeOrder(saved: unknown, defaults: TreeOrder): TreeOrder {
  const children = savedChildren(saved);
  // A layer the user moved into another group stays there: it is not added back to its catalogue group.
  const known = new Set(Object.values(defaults.children).flat().filter((k) => !isGroupKey(k)));
  const placed = new Map<NodeKey, string>();
  for (const [parent, list] of Object.entries(children)) {
    if (!(parent in defaults.children) || !Array.isArray(list)) continue;
    for (const k of list) if (known.has(k) && !placed.has(k)) placed.set(k, parent);
  }
  const merged: Record<string, NodeKey[]> = {};
  for (const [parent, list] of Object.entries(defaults.children)) {
    const own = list.filter((k) => isGroupKey(k) || (placed.get(k) ?? parent) === parent);
    const movedIn = (children[parent] ?? []).filter((k) => placed.get(k) === parent && !list.includes(k));
    merged[parent] = mergeIds(children[parent], [...own, ...movedIn]);
  }
  return { children: merged };
}

/** Parent of each node in the user's list order (a layer moved into another group belongs to that group). */
export function orderParents(order: TreeOrder): Map<string, string> {
  const parents = new Map<string, string>();
  for (const [parent, list] of Object.entries(order.children)) for (const k of list) if (!parents.has(idOf(k))) parents.set(idOf(k), parent);
  return parents;
}

/** Moves a layer from one group to another, at `toIndex` among its new siblings. */
export function moveAcross(order: TreeOrder, from: string, to: string, key: NodeKey, toIndex: number): TreeOrder {
  if (from === to) return moveChild(order, from, key, toIndex);
  if (isGroupKey(key)) return order; // groups keep their parent (no group inside itself)
  const target = (order.children[to] ?? []).filter((k) => k !== key);
  const index = Math.max(0, Math.min(toIndex, target.length));
  return {
    children: {
      ...order.children,
      [from]: (order.children[from] ?? []).filter((k) => k !== key),
      [to]: [...target.slice(0, index), key, ...target.slice(index)],
    },
  };
}

function savedChildren(saved: unknown): Record<string, NodeKey[]> {
  if (!saved || typeof saved !== 'object') return {};
  if ('children' in saved) return (saved as TreeOrder).children ?? {};
  const flat = saved as Partial<FlatOrder>;
  const children: Record<string, NodeKey[]> = {};
  if (Array.isArray(flat.groups)) children[ROOT] = flat.groups.map(groupKey);
  for (const [group, ids] of Object.entries(flat.layers ?? {})) if (Array.isArray(ids)) children[group] = ids.map(layerKey);
  return children;
}

/** Moves `key` so that it ends up at `toIndex` among its siblings. */
export function moveId<T extends string>(list: readonly T[], key: T, toIndex: number): T[] {
  const rest = list.filter((x) => x !== key);
  const index = Math.max(0, Math.min(toIndex, rest.length));
  return [...rest.slice(0, index), key, ...rest.slice(index)];
}

export function moveChild(order: TreeOrder, parent: string, key: NodeKey, toIndex: number): TreeOrder {
  return { children: { ...order.children, [parent]: moveId(order.children[parent] ?? [], key, toIndex) } };
}

/** Every node depth-first in list order (each group just before its contents): top of the list first. */
export function flattenNodes(order: TreeOrder, parent = ROOT, seen = new Set<string>()): NodeKey[] {
  if (seen.has(parent)) return [];
  seen.add(parent);
  return (order.children[parent] ?? []).flatMap((key) =>
    isGroupKey(key) ? [key, ...flattenNodes(order, idOf(key), seen)] : [key],
  );
}

/** Layer ids depth-first in list order: top of the list first. The map draws them in reverse. */
export const flattenLayers = (order: TreeOrder): string[] =>
  flattenNodes(order).filter((key) => !isGroupKey(key)).map(idOf);

/** The catalogue group whose rows are the saved AOIs rather than tile layers. */
export const AOI_GROUP_ID = 'aois';
/** The root catalogue row that switches the background imagery on and off. */
export const BASEMAP_LAYER_ID = 'satellite-imagery';
