// The export's legend (owner, 24 Nov 2026): legend.html (any browser, prints well), legend.png (to paste in a report, and
// shown on the Google Earth map from the KMZ), and a QGIS style beside each shapefile so it opens in the same colours.
// The picture is drawn here with a small 5 x 7 dot font: no other program or library is needed.
import { crc32, deflateSync } from 'node:zlib';
import type { ExportLayer, ExportPart } from './aoiExport.ts';

export interface LegendRow {
  label: string;
  /** area: filled; outline: a buffer (edge only); line; point. */
  kind: 'area' | 'outline' | 'line' | 'point';
  color: string;
}

/** The coloured layers with something in them, in the export's order. */
export function legendRows(parts: readonly ExportPart[]): LegendRow[] {
  return parts.flatMap((p) =>
    p.layers
      .filter((l) => l.color && l.legend && l.kind !== 'table' && l.features.length)
      .map((l) => ({ label: l.legend!, kind: l.kind === 'point' ? ('point' as const) : l.kind === 'line' ? ('line' as const) : l.name.startsWith('buffer_') || l.name === 'aoi_outline' ? ('outline' as const) : ('area' as const), color: l.color! })),
  );
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const swatch = (r: LegendRow): string =>
  r.kind === 'point'
    ? `<circle cx="16" cy="9" r="6" fill="${r.color}" stroke="#222"/>`
    : r.kind === 'line'
      ? `<path d="M2 9H30" stroke="${r.color}" stroke-width="3"/>`
      : `<rect x="3" y="2" width="26" height="14" fill="${r.color}" fill-opacity="${r.kind === 'outline' ? 0 : 0.45}" stroke="${r.color}" stroke-width="2"${r.kind === 'outline' ? ' stroke-dasharray="4 2"' : ''}/>`;

export function legendHtml(title: string, rows: readonly LegendRow[], words: readonly string[]): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Legend</title>
<style>body{font:14px/1.4 system-ui,Segoe UI,Arial,sans-serif;margin:20px;color:#1c2430;background:#fff}h1{font-size:18px;margin:0 0 4px}p{margin:2px 0;color:#5b6878}ul{list-style:none;margin:12px 0;padding:0}li{display:flex;align-items:center;gap:10px;padding:3px 0}svg{flex:none}</style></head><body>
<h1>${esc(title)}</h1>${words.map((w) => `<p>${esc(w)}</p>`).join('')}<ul>${rows.map((r) => `<li><svg width="32" height="18">${swatch(r)}</svg><span>${esc(r.label)}</span></li>`).join('')}</ul>
<p>Solid areas take land inside the AOI. Dashed outlines are the whole distance a rule keeps. Preliminary prospecting information only.</p></body></html>\n`;
}

// ---- The picture ---------------------------------------------------------------------------------
/** 5 x 7 dot font, ASCII 32-126, five columns a letter, lowest bit at the top. */
const FONT = Buffer.from(
  '0000000000' + '00005f0000' + '0007000700' + '147f147f14' + '242a7f2a12' + '2313086462' + '3649552250' + '0005030000' + '001c224100' + '0041221c00' + '14083e0814' + '08083e0808' + '0050300000' + '0808080808' + '0060600000' + '2010080402' +
    '3e5149453e' + '00427f4000' + '4261514946' + '2141454b31' + '1814127f10' + '2745454539' + '3c4a494930' + '0171090503' + '3649494936' + '064949291e' + '0036360000' + '0056360000' + '0814224100' + '1414141414' + '0041221408' + '0201510906' +
    '324979413e' + '7e1111117e' + '7f49494936' + '3e41414122' + '7f4141221c' + '7f49494941' + '7f09090901' + '3e4149497a' + '7f0808087f' + '00417f4100' + '2040413f01' + '7f08142241' + '7f40404040' + '7f020c027f' + '7f0408107f' + '3e4141413e' +
    '7f09090906' + '3e4151215e' + '7f09192946' + '4649494931' + '01017f0101' + '3f4040403f' + '1f2040201f' + '3f4038403f' + '6314081463' + '0708700807' + '6151494543' + '007f414100' + '0204081020' + '0041417f00' + '0402010204' + '4040404040' +
    '0001020400' + '2054545478' + '7f48444438' + '3844444420' + '384444487f' + '3854545418' + '087e090102' + '0c5252523e' + '7f08040478' + '00447d4000' + '2040443d00' + '7f10284400' + '00417f4000' + '7c04180478' + '7c08040478' + '3844444438' +
    '7c14141408' + '081414187c' + '7c08040408' + '4854545420' + '043f444020' + '3c4040207c' + '1c2040201c' + '3c4030403c' + '4428102844' + '0c5050503c' + '4464544c44' + '0008364100' + '00007f0000' + '0041360800' + '1008081008',
  'hex',
);
const SCALE = 2;
const ADVANCE = 6 * SCALE;
const ROW = 24;
const PAD = 14;

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
/** Letters the dot font has (the rest as the nearest plain one). */
const plain = (s: string): string => s.replace(/[’‘]/g, "'").replace(/[–—]/g, '-').replace(/[·•]/g, '-').replace(/²/g, '2').replace(/[^\x20-\x7e]/g, '?');

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

export function legendPng(title: string, rows: readonly LegendRow[]): Buffer {
  const lines = [{ text: plain(title).slice(0, 70) }, ...rows.map((r) => ({ text: plain(r.label).slice(0, 70) }))];
  const width = PAD * 2 + 44 + Math.max(...lines.map((l) => l.text.length)) * ADVANCE;
  const height = PAD * 2 + ROW * (rows.length + 1) + ROW;
  const px = Buffer.alloc(width * height * 3, 255);
  const dot = (x: number, y: number, c: readonly number[], a = 1): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 3;
    for (let k = 0; k < 3; k++) px[i + k] = Math.round(px[i + k]! * (1 - a) + c[k]! * a);
  };
  const rect = (x0: number, y0: number, w: number, h: number, c: readonly number[], a = 1): void => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) dot(x, y, c, a);
  };
  const text = (s: string, x0: number, y0: number, c: readonly number[], bold = false): void => {
    [...s].forEach((ch, n) => {
      const at = (ch.charCodeAt(0) - 32) * 5;
      for (let col = 0; col < 5; col++)
        for (let row = 0; row < 7; row++)
          if ((FONT[at + col]! >> row) & 1) rect(x0 + n * ADVANCE + col * SCALE, y0 + row * SCALE, SCALE + (bold ? 1 : 0), SCALE, c);
    });
  };
  const ink = [28, 36, 48];
  rect(0, 0, width, 2, ink);
  rect(0, height - 2, width, 2, ink);
  rect(0, 0, 2, height, ink);
  rect(width - 2, 0, 2, height, ink);
  text(lines[0]!.text, PAD, PAD, ink, true);
  rows.forEach((r, i) => {
    const y = PAD + ROW * (i + 1) + 4;
    const c = rgb(r.color);
    if (r.kind === 'point') {
      for (let dy = -7; dy <= 7; dy++) for (let dx = -7; dx <= 7; dx++) if (dx * dx + dy * dy <= 49) dot(PAD + 16 + dx, y + 7 + dy, dx * dx + dy * dy > 33 ? ink : c);
    } else if (r.kind === 'line') rect(PAD, y + 5, 32, 4, c);
    else {
      if (r.kind === 'area') rect(PAD, y, 32, 14, c, 0.45);
      for (let x = 0; x < 32; x++)
        if (r.kind === 'area' || x % 8 < 5) {
          rect(PAD + x, y, 1, 2, c);
          rect(PAD + x, y + 12, 1, 2, c);
        }
      rect(PAD, y, 2, 14, c);
      rect(PAD + 30, y, 2, 14, c);
    }
    text(lines[i + 1]!.text, PAD + 44, y, ink);
  });
  text('Preliminary prospecting information only', PAD, height - PAD - 14, [110, 120, 132]);
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) px.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A QGIS style (.qml, read by itself beside a shapefile): the layer's colour, as in the app. */
export function qml(layer: ExportLayer): string {
  const [r, g, b] = rgb(layer.color!);
  const outline = layer.name.startsWith('buffer_') || layer.name === 'aoi_outline';
  const opt = (name: string, value: string): string => `<Option type="QString" name="${name}" value="${value}"/>`;
  const symbol =
    layer.kind === 'point'
      ? `<symbol type="marker" name="0"><layer class="SimpleMarker" enabled="1"><Option type="Map">${opt('name', 'circle')}${opt('color', `${r},${g},${b},255`)}${opt('outline_color', '30,30,30,255')}${opt('size', '2.4')}</Option></layer></symbol>`
      : layer.kind === 'line'
        ? `<symbol type="line" name="0"><layer class="SimpleLine" enabled="1"><Option type="Map">${opt('line_color', `${r},${g},${b},255`)}${opt('line_width', '0.6')}</Option></layer></symbol>`
        : `<symbol type="fill" name="0"><layer class="SimpleFill" enabled="1"><Option type="Map">${opt('color', `${r},${g},${b},${outline ? 0 : 90}`)}${opt('style', outline ? 'no' : 'solid')}${opt('outline_color', `${r},${g},${b},255`)}${opt('outline_style', outline ? 'dash' : 'solid')}${opt('outline_width', '0.5')}</Option></layer></symbol>`;
  return `<!DOCTYPE qgis PUBLIC 'http://mrcc.com/qgis.dtd' 'SYSTEM'>\n<qgis styleCategories="Symbology" version="3.28"><renderer-v2 type="singleSymbol" symbollevels="0" enableorderby="0"><symbols>${symbol}</symbols></renderer-v2></qgis>\n`;
}
