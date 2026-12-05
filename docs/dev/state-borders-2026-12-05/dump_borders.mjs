// Reads each state's State border PMTiles (served by the 8813 server, and the old backups from disk), decodes the
// tiles at one zoom over each check window and writes GeoJSON lines per window.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const imp = (m) => import(pathToFileURL(req.resolve(m)).href);
const req = createRequire('E:/WebGIS-data/web-gis-merge/package.json');
const { PMTiles, FetchSource } = await imp('pmtiles');
const { VectorTile } = await imp('@mapbox/vector-tile');
const { PbfReader } = await imp('pbf');

class FileSource {
  constructor(p) { this.p = p; this.buf = readFileSync(p); }
  getKey() { return this.p; }
  async getBytes(offset, length) { const b = this.buf.subarray(offset, offset + length); return { data: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; }
}
const base = 'http://127.0.0.1:8813/tiles/';
const sets = [
  { state: 'vic', when: 'new', src: new FetchSource(base + 'state-border.pmtiles') },
  { state: 'qld', when: 'new', src: new FetchSource(base + 'qld/qld-state-border-border.pmtiles') },
  { state: 'nsw', when: 'new', src: new FetchSource(base + 'nsw/state-border-clip.pmtiles') },
  { state: 'qld', when: 'old', src: new FileSource('E:/WebGIS-data/tiles/qld/_backup-2026-12-05/qld-state-border-border.pmtiles') },
  { state: 'nsw', when: 'old', src: new FileSource('E:/WebGIS-data/tiles/nsw/_backup-2026-12-05/state-border-clip.pmtiles') },
];
const windows = {
  'cameron-corner': [139.5, -30.0, 142.5, -27.5],
  'vic-sa-nsw-corner': [139.8, -35.2, 142.2, -32.8],
  'port-phillip': [144.2, -38.7, 145.8, -37.7],
  'moreton-bay': [152.8, -27.8, 153.6, -26.9],
  'kgari': [152.6, -26.1, 153.5, -24.6],
  'sydney': [150.9, -34.2, 151.5, -33.6],
  'australia-se': [137.0, -39.5, 154.5, -9.0],
};
const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat, z) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z); };
const out = {};
for (const s of sets) {
  const pm = new PMTiles(s.src);
  const h = await pm.getHeader();
  for (const [name, [w, so, e, n]] of Object.entries(windows)) {
    const z = name === 'australia-se' ? 5 : 9;
    const feats = [];
    for (let x = lon2x(w, z); x <= lon2x(e, z); x++) for (let y = lat2y(n, z); y <= lat2y(so, z); y++) {
      const t = await pm.getZxy(z, x, y);
      if (!t) continue;
      const vt = new VectorTile(new PbfReader(new Uint8Array(t.data)));
      for (const lname of Object.keys(vt.layers)) {
        const L = vt.layers[lname];
        for (let i = 0; i < L.length; i++) feats.push(L.feature(i).toGeoJSON(x, y, z));
      }
    }
    out[`${s.state}-${s.when}-${name}`] = { type: 'FeatureCollection', zoom: z, window: [w, so, e, n], header: { minZoom: h.minZoom, maxZoom: h.maxZoom }, features: feats };
  }
}
writeFileSync(process.argv[2], JSON.stringify(out));
const summary = {};
for (const [k, fc] of Object.entries(out)) summary[k] = [...new Set(fc.features.map((f) => (f.properties.state ?? f.properties.border)))].sort();
console.log(JSON.stringify(summary, null, 1));
