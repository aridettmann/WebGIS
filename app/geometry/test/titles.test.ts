// Titles: proprietor reading, parcel keys, owner sets, contact colours and the Terrain list. Invented names only.
import { describe, expect, it } from 'vitest';
import { contactColour, entityOf, extractTitle, landownerCount, ownerSetKey, proprietorNames, propertyOwners, spiKey, terrainOrder, terrainPlans } from '../src/titles.ts';

describe('reading a title', () => {
  it('reads every proprietor without qualifiers or addresses, and keeps company names whole', () => {
    expect(proprietorNames('Estate Fee Simple\nJoint Proprietors\nALICE EXAMPLE\nBOB SAMPLE both of 1 TEST ROAD NOWHERE VIC 3999\nAB123456C 01/01/2020')).toEqual(['ALICE EXAMPLE', 'BOB SAMPLE']);
    expect(proprietorNames('Sole Proprietor\nCAROL INVENTED PTY\nLTD of PO BOX 1 NOWHERE VIC 3999')).toEqual(['CAROL INVENTED PTY LTD']);
    expect(proprietorNames('Tenants in Common\nDAN MADEUP and ERIN FICTION of 2 FAKE LANE NOWHERE')).toEqual(['DAN MADEUP', 'ERIN FICTION']);
  });
  it('classifies owner type, tenure, co-ownership and registration only from explicit words', () => {
    expect(entityOf('CAROL INVENTED PTY LTD')[0]).toBe('company');
    expect(entityOf('SOMEWHERE SHIRE COUNCIL')[0]).toBe('public_authority');
    expect(entityOf('ALICE EXAMPLE')[0]).toBe('unknown');
    const e = extractTitle('Transfer of Land Act 1958\nVOLUME 01234 FOLIO 056\nLAND DESCRIPTION\n---\nLot 3 on Lodged Plan 123456 and Lot 4 on Title Plan 77.\nREGISTERED PROPRIETOR\n---\nEstate Fee Simple\nJoint Proprietors\nALICE EXAMPLE\nBOB SAMPLE both of 1 TEST ROAD\nENCUMBRANCES');
    expect(e).toMatchObject({ readable: true, volume: '01234', folio: '056', spis: ['3\\LP123456', '4\\TP77'], owners: ['ALICE EXAMPLE', 'BOB SAMPLE'], tenure: 'freehold_fee_simple', coOwnership: 'unknown', registration: 'torrens', ownerType: 'unknown' }); // "Joint Proprietors" alone does not say joint tenants
    expect(extractTitle('').readable).toBe(false);
  });
  it('turns Crown allotments into references only with a verified parish code', () => {
    const ok = extractTitle('LAND DESCRIPTION\nCrown Allotment 9C Parish of Wurrook.\nREGISTERED PROPRIETOR\nSole Proprietor\nX Y of Z\nENCUMBRANCES');
    expect(ok.spis).toEqual(['9C\\PP3912']);
    const unknown = extractTitle('LAND DESCRIPTION\nCrown Allotment 5 Section 2 Parish of Nowhereville.\nREGISTERED PROPRIETOR\nSole Proprietor\nX Y of Z\nENCUMBRANCES');
    expect([unknown.spis, unknown.parcelReferenceComplete]).toEqual([[], false]);
  });
  it('compares parcel references', () => {
    expect(spiKey(' 04/ps0542843a ')).toBe('04\\PS542843A');
    expect(spiKey('2\\TP7777B')).toBe('2\\TP7777');
    expect(spiKey('09C\\PP02429')).toBe('9C\\PP2429');
  });
});

describe('owners', () => {
  const t = (owners: string[], parcels: string[], extra = {}) => ({ id: 'x', owners, parcels, confirmed: parcels.length > 0, binned: false, ...extra });
  it('one owner set, partial and full titles, conflicts flagged and never merged, confirmations as a fallback', () => {
    const p = propertyOwners(['1\\PS1', '2\\PS1'], [t(['A B', 'C D'], ['1\\PS1'])], []);
    expect(p).toMatchObject({ owners: ['A B', 'C D'], basis: 'title', conflict: false, titleStatus: 'partial' });
    expect(propertyOwners(['1\\PS1'], [t(['A B'], ['1\\PS1']), t(['c d', 'a b'].map((x) => x.toUpperCase()), ['1\\PS1'])], []).conflict).toBe(true);
    expect(propertyOwners(['1\\PS1'], [t(['A B'], ['1\\PS1'])], []).titleStatus).toBe('full');
    expect(propertyOwners(['1\\PS1'], [], [{ owners: ['E F'], parcels: [] }])).toMatchObject({ owners: ['E F'], basis: 'user-confirmed', titleStatus: 'none' });
    expect(propertyOwners(['1\\PS1'], [t(['A B'], ['1\\PS1'], { binned: true })], []).basis).toBe('unknown');
    expect(ownerSetKey(['b  b', 'A A'])).toBe(ownerSetKey(['a a', 'B B']));
    expect(landownerCount([{ owners: ['A B', 'C D'] }, { owners: ['a b'] }, { owners: [] }])).toEqual({ known: 2, unknownProperties: 1 });
  });
  it('colours contacts: green > amber > purple > blue > grey', () => {
    const c = (phone: string, email: string, status: string) => ({ phone, email, status }) as never;
    expect(contactColour([c('1', '', 'verified business')])).toBe('green');
    expect(contactColour([c('1', '', 'possibly outdated')])).toBe('amber');
    expect(contactColour([c('', 'x@y', 'unverified lead')])).toBe('purple');
    expect(contactColour([c('1', '', 'appointed representative')])).toBe('blue');
    expect(contactColour([])).toBe('grey');
  });
});

describe('Terrain list', () => {
  it('one row per parcel, volume/folio when known, duplicates once, others listed with a reason', () => {
    const o = terrainOrder([
      { pfi: '1', parcelPfi: 'a', spi: '4\\PS542843' },
      { pfi: '1', parcelPfi: 'b', spi: '4\\PS542843' },
      { pfi: '1', parcelPfi: 'c', spi: '9C\\PP2429' },
      { pfi: '2', parcelPfi: 'd', spi: '1\\LP116733', volume: '1234', folio: '56' },
      { pfi: '2', parcelPfi: 'e', spi: '7~13\\PP1234' },
      { pfi: '2', parcelPfi: 'f', spi: '' },
      { pfi: '2', parcelPfi: 'g', spi: 'CP123456' },
    ]);
    expect(o.titlesCsv).toBe('Volume,Folio\r\n1234,56\r\n,\r\nLot,Plan\r\n4,PS542843\r\n9C,PP2429\r\n,\r\n');
    expect(o.notIncluded.map((r) => r.parcelPfi)).toEqual(['e', 'f', 'g']);
    expect(o.notIncludedCsv!.split('\r\n')[0]).toBe('prop_pfi,spi,parcel_id,product,reason,address');
    expect(terrainPlans(['4\\PS542843', '5\\PS542843', '9C\\PP2429', '1\\LP116733'])).toBe('PS542843\r\nLP116733\r\n');
  });
});

describe('owner group outlines', () => {
  it('joins pieces up to 30 m apart into one outline with a label inside; far pieces stay apart', async () => {
    const proj4 = (await import('proj4')).default;
    const t = proj4('EPSG:4326', '+proj=utm +zone=55 +south +ellps=GRS80 +units=m +no_defs');
    const ll = (x: number, y: number): [number, number] => t.inverse([400_000 + x, 5_800_000 + y]) as [number, number];
    const sq = (x0: number, y0: number, s: number) => ({ type: 'Polygon' as const, coordinates: [[ll(x0, y0), ll(x0 + s, y0), ll(x0 + s, y0 + s), ll(x0, y0 + s), ll(x0, y0)]] });
    const { groupOutline } = await import('../src/land.ts');
    const near = groupOutline([sq(0, 0, 500), sq(520, 0, 500)]);
    expect(near.outline!.coordinates).toHaveLength(1);
    expect(near.clearM).toBeGreaterThan(200);
    const far = groupOutline([sq(0, 0, 500), sq(600, 0, 500)]);
    expect(far.outline!.coordinates).toHaveLength(2);
  });
});
