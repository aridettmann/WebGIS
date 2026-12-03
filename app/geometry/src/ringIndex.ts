// Fast "is this point inside?" for polygons given as rings in metres (EPSG:7855): a strip index of the edges.
// Even-odd over every ring, so holes count whatever their winding. No dependencies (main thread, worker, server).

const BAND_M = 200;

export type Ring = ArrayLike<number>; // flat [x0, y0, x1, y1, ...], closed or not

export class RingIndex {
  private readonly lines: Float64Array;
  private readonly bands = new Map<number, Int32Array>();
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly edgeCount: number;

  constructor(rings: readonly Ring[]) {
    let n = 0;
    for (const r of rings) n += r.length / 2;
    const edges = new Float64Array(n * 4);
    let e = 0;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of rings) {
      const k = r.length / 2;
      for (let i = 0; i < k; i++) {
        const j = (i + 1) % k;
        const x1 = r[2 * i]!;
        const y1 = r[2 * i + 1]!;
        const x2 = r[2 * j]!;
        const y2 = r[2 * j + 1]!;
        if (x1 === x2 && y1 === y2) continue;
        edges[4 * e] = x1;
        edges[4 * e + 1] = y1;
        edges[4 * e + 2] = x2;
        edges[4 * e + 3] = y2;
        e++;
        if (x1 < minX) minX = x1;
        if (x1 > maxX) maxX = x1;
        if (y1 < minY) minY = y1;
        if (y1 > maxY) maxY = y1;
      }
    }
    this.lines = edges.subarray(0, e * 4);
    this.edgeCount = e;
    this.minX = minX;
    this.minY = minY;
    this.maxX = maxX;
    this.maxY = maxY;
    const lists = new Map<number, number[]>();
    for (let i = 0; i < e; i++) {
      const y1 = this.lines[4 * i + 1]!;
      const y2 = this.lines[4 * i + 3]!;
      const b0 = Math.floor((Math.min(y1, y2) - minY) / BAND_M);
      const b1 = Math.floor((Math.max(y1, y2) - minY) / BAND_M);
      for (let b = b0; b <= b1; b++) {
        const list = lists.get(b);
        if (list) list.push(i);
        else lists.set(b, [i]);
      }
    }
    for (const [b, list] of lists) this.bands.set(b, Int32Array.from(list));
  }

  get empty(): boolean {
    return this.edgeCount === 0;
  }

  /** Every edge line, flat [x1, y1, x2, y2, ...] in metres, ring by ring in the order given (read only). */
  edges(): Float64Array {
    return this.lines;
  }

  /** Inside (holes excluded), point in metres. */
  containsXY(x: number, y: number): boolean {
    if (!(x >= this.minX && x <= this.maxX && y >= this.minY && y <= this.maxY)) return false;
    const list = this.bands.get(Math.floor((y - this.minY) / BAND_M));
    if (!list) return false;
    let inside = false;
    const E = this.lines;
    for (let k = 0; k < list.length; k++) {
      const e = list[k]!;
      const y1 = E[4 * e + 1]!;
      const y2 = E[4 * e + 3]!;
      if (y1 > y !== y2 > y) {
        const x1 = E[4 * e]!;
        const x2 = E[4 * e + 2]!;
        if (x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) inside = !inside;
      }
    }
    return inside;
  }
}
