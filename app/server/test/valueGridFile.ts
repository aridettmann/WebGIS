// Writes a value grid file as tools/wind_rasters.py does (shared by the raster value and terrain tests).
import { deflateSync } from 'node:zlib';

/** A value grid as tools/wind_rasters.py writes it (float32, byte-shuffled, deflated blocks). */
export function gridFile(cells: number[][], block: number, gt: number[]): Buffer {
  const h = cells.length;
  const w = cells[0]!.length;
  const bx = Math.ceil(w / block);
  const by = Math.ceil(h / block);
  const blocks: Buffer[] = [];
  for (let j = 0; j < by; j++)
    for (let i = 0; i < bx; i++) {
      const f = new Float32Array(block * block).fill(-9999);
      let any = false;
      for (let r = 0; r < block; r++)
        for (let c = 0; c < block; c++) {
          const v = cells[j * block + r]?.[i * block + c];
          if (v !== undefined) f[r * block + c] = v;
          if (v !== undefined && v !== -9999) any = true;
        }
      const raw = new Uint8Array(f.buffer);
      const n = f.length;
      const sh = Buffer.alloc(raw.length);
      for (let k = 0; k < 4; k++) for (let m = 0; m < n; m++) sh[k * n + m] = raw[4 * m + k]!;
      blocks.push(any ? deflateSync(sh) : Buffer.alloc(0));
    }
  const head = Buffer.from(JSON.stringify({ width: w, height: h, geotransform: gt, nodata: -9999, block, blocksX: bx, blocksY: by, dtype: 'float32' }));
  const start = 12 + head.length + 8 * blocks.length;
  const index = Buffer.alloc(8 * blocks.length);
  let off = start;
  blocks.forEach((b, i) => {
    index.writeUInt32LE(b.length ? off : 0, 8 * i);
    index.writeUInt32LE(b.length, 8 * i + 4);
    off += b.length;
  });
  const len = Buffer.alloc(4);
  len.writeUInt32LE(head.length);
  return Buffer.concat([Buffer.from('WGRID001', 'latin1'), len, head, index, ...blocks]);
}
