// Layer glossary: the record rows and the two downloads.
import { describe, expect, it } from 'vitest';
import { glossaryCsv, glossaryMarkdown, recordRows, sizeWords, type Glossary, type GlossaryRecord } from '../glossary/glossary';

const rec = (over: Partial<GlossaryRecord> = {}): GlossaryRecord => ({
  id: 'planning-zones',
  name: 'Planning zones',
  group: 'Planning / Usefull Planning',
  what: 'Planning scheme zones.',
  kind: 'Multipolygon',
  coverage: 'Victoria',
  count: 51264,
  cells: null,
  bytes: 139_000_000,
  crs: 'EPSG:3111',
  publisher: 'Vicmap Planning, State of Victoria',
  dataset: 'planning_scheme_zones/MapServer/0',
  obtained: 'downloaded from spatial.planning.vic.gov.au on 2026-10-21',
  obtainedDate: '2026-10-21',
  sourceFile: '~\\layer-0462.gpkg',
  sourceFileDate: '2026-10-21',
  dataDate: '2026-10-21',
  dataDateFrom: "our copy of the publisher's live service, taken that day",
  newestInData: '2026-10-20 (field UFI_CREATED)',
  builtDate: '2026-11-19',
  rating: 'Current',
  ratingReason: 'data dated 2026-10-21',
  nature: 'official',
  rely: 'Zones change by amendment, "check" the scheme.',
  landRules: [],
  sections: ['Planning'],
  display: 'built',
  updates: 'No',
  refresh: 'Download it again (owner approval).',
  licence: 'not recorded',
  credit: null,
  notRecorded: ['licence'],
  ...over,
});

describe('glossary', () => {
  it('reads a record as plain rows', () => {
    const rows = Object.fromEntries(recordRows(rec()));
    expect(rows['How current']).toBe('Current — data dated 2026-10-21');
    expect(rows['How the app uses it']).toBe('Shown on the map; AOI sections: Planning');
    expect(rows['Amount']).toBe('51,264 features');
    expect(rows['Updates by itself']).toBe('No');
    expect(sizeWords(139_000_000)).toBe('139.0 MB');
  });
  it('downloads every layer as CSV (quoted where needed) and as a readable document', () => {
    const g: Glossary = { version: 1, generated: '2026-11-21T09:00:00', note: 'Preliminary prospecting information. None of these layers update by themselves.', layers: [rec(), rec({ id: 'x', name: 'Other', group: 'Other', landRules: ['Roads'] })] };
    const csv = glossaryCsv(g).split('\r\n');
    expect(csv).toHaveLength(4);
    expect(csv[0]!.startsWith('Id,Name,Group,What it shows')).toBe(true);
    expect(csv[1]).toContain('"Zones change by amendment, ""check"" the scheme."');
    const md = glossaryMarkdown(g);
    expect(md).toContain('# Layer glossary');
    expect(md).toContain('**Do any layers update by themselves?** None of these layers update by themselves.');
    expect(md).toContain('### Planning zones');
    expect(md).toContain('land rule: Roads');
  });
});
