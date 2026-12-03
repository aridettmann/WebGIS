// The elevation downloader's pure parts (no requests are made here).
import { describe, expect, it } from 'vitest';
import { CLIENT, DEMH_PX, GA_WCS, VICTORIA, copernicusUrl, judge, tilesFor, wcsUrl, withMargin } from '../download_dem.ts';

const bytes = (...b: number[]): Uint8Array => new Uint8Array(b);
const text = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('download_dem', () => {
  it('uses a generic client name', () => {
    expect(CLIENT).toBe('web-gis-prospecting/1.0');
  });

  it('covers Victoria plus 5 km in 0.5° tiles', () => {
    const box = withMargin(VICTORIA);
    expect(box[0]).toBeLessThan(140.96 - 0.05);
    expect(box[3]).toBeGreaterThan(-33.98 + 0.04);
    const tiles = tilesFor(box, 0.5, 'demh1s');
    expect(tiles.length).toBe(20 * 12);
    expect(tiles[0]).toEqual({ name: 'demh1s_S39p50_E140p50', box: [140.5, -39.5, 141, -39] });
    expect(new Set(tiles.map((t) => t.name)).size).toBe(tiles.length);
    for (const t of tiles) expect(t.box[2] - t.box[0]).toBeCloseTo(0.5, 9);
  });

  it('sends only the layer name and the box', () => {
    const url = new URL(wcsUrl(GA_WCS, '1', [143, -38, 143.5, -37.5], DEMH_PX));
    expect(url.host).toBe('services.ga.gov.au');
    expect([...url.searchParams.keys()].sort()).toEqual(['BBOX', 'COVERAGE', 'CRS', 'FORMAT', 'HEIGHT', 'REQUEST', 'SERVICE', 'VERSION', 'WIDTH']);
    expect(url.searchParams.get('BBOX')).toBe('143,-38,143.5,-37.5');
    expect(url.searchParams.get('WIDTH')).toBe('1800');
  });

  it('names Copernicus tiles by their south-west corner', () => {
    expect(copernicusUrl(144, -38)).toBe('https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S38_00_E144_00_DEM/Copernicus_DSM_COG_10_S38_00_E144_00_DEM.tif');
  });

  it('accepts only a GeoTIFF and stops on refusals, CAPTCHAs, HTML pages and service errors', () => {
    expect(judge(200, 'image/tiff', bytes(0x49, 0x49, 0x2a, 0x00, 1))).toEqual({ ok: true });
    expect(judge(200, 'application/octet-stream', bytes(0x4d, 0x4d, 0x00, 0x2a))).toEqual({ ok: true });
    expect(judge(403, 'text/html', text('<html>no</html>'))).toMatchObject({ ok: false, stop: true });
    expect(judge(401, null, bytes())).toMatchObject({ ok: false, stop: true });
    expect(judge(429, null, bytes())).toMatchObject({ ok: false, stop: true });
    expect(judge(200, 'text/html', text('<html><body>Please complete the CAPTCHA</body></html>'))).toMatchObject({ ok: false, stop: true, reason: expect.stringContaining('CAPTCHA') });
    expect(judge(200, 'text/html; charset=utf-8', text('<!doctype html><html>terms</html>'))).toMatchObject({ ok: false, stop: true, reason: expect.stringContaining('HTML') });
    expect(judge(200, 'application/vnd.ogc.se_xml', text('<?xml version="1.0"?><ServiceExceptionReport>bad coverage</ServiceExceptionReport>'))).toMatchObject({ ok: false, stop: true, reason: expect.stringContaining('bad coverage') });
    expect(judge(404, null, bytes())).toMatchObject({ ok: false, stop: false });
    expect(judge(503, null, bytes())).toMatchObject({ ok: false, stop: false });
  });
});
