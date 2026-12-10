// Vicmap's road class for the roads the land rules index holds, as a small list in catalog/road-classes-vic.json, so
// Access tracks works on computers without the 400 MB source layer. Only the roads that are NOT ordinary public roads
// are listed (freeways, highways, 4WD tracks and lesser), by their number in the source layer ("430:<number>").
//   node tools/build_road_classes.mjs <land-rules.sqlite>
// Run it again when the land rules index is rebuilt from another road layer (the server checks `version`).
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const index = new DatabaseSync(process.argv[2], { readOnly: true });
const meta = (key) => index.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value;
const source = JSON.parse(meta('source_430'));
const db = new DatabaseSync(source.path, { readOnly: true });
const ids = (where) => {
  let last = 0;
  return db
    .prepare(`SELECT _local_fid AS f FROM features WHERE ${where} ORDER BY _local_fid`)
    .all()
    .map(({ f }) => {
      const step = Number(f) - last;
      last = Number(f);
      return step;
    });
};
const out = {
  about: 'Roads by Vicmap class (Vicmap Transport, CC BY 4.0). Numbers are the steps between one road number and the next.',
  version: meta('land_rules_version'),
  date: source.date,
  freeway: ids('class_code = 0'),
  highway: ids('class_code = 1'),
  track: ids('class_code >= 7'),
};
const path = resolve(import.meta.dirname, '../catalog/road-classes-vic.json');
writeFileSync(path, `{\n${Object.entries(out).map(([k, v]) => `"${k}":${JSON.stringify(v)}`).join(',\n')}\n}\n`);
console.log(path, out.freeway.length, 'freeway,', out.highway.length, 'highway,', out.track.length, 'track');
