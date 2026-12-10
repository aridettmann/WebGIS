// "Open in Google Earth": the AOI's turbines at true size as a .kmz (one doc.kml, stored uncompressed in a zip),
// made in the browser and downloaded; Google Earth Pro opens it on a double-click, Google Earth on the web through
// Projects > Open > Import KML file. Nothing is sent anywhere. Preliminary prospecting information only.
import { ACCIONA_LAYOUT_NAME } from '@webgis/geometry/accionaProjects';
import { accionaShown } from '../turbines/shownLayout';
import { turbinesKml } from '@webgis/geometry/turbine3d';
import { activeLayout, readLayouts } from '@webgis/geometry/turbineLayouts';
import { useStore } from '../state/store';
import { aoiTurbines } from './topoActions';

/** The shown layout's name when the variation has more than one (named in the file), else null. */
function layoutName(): string | null {
  const s = useStore.getState();
  const tv = s.turbines && s.openAoi && s.turbines.aoiId === s.openAoi.id && s.turbines.variationId === s.openAoi.variationId ? s.turbines : null;
  if (accionaShown(tv)) return ACCIONA_LAYOUT_NAME;
  const layouts = tv?.layouts ?? readLayouts(s.openAoi?.version);
  return layouts.layouts.length > 1 ? activeLayout(layouts).name : null;
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (d: Uint8Array): number => {
  let c = 0xffffffff;
  for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A zip of one file, stored (no compression). */
export function storedZip(name: string, data: Uint8Array): Uint8Array {
  const fname = new TextEncoder().encode(name);
  const crc = crc32(data);
  const local = new DataView(new ArrayBuffer(30));
  local.setUint32(0, 0x04034b50, true);
  local.setUint16(4, 20, true);
  local.setUint16(6, 0x0800, true);
  local.setUint32(14, crc, true);
  local.setUint32(18, data.length, true);
  local.setUint32(22, data.length, true);
  local.setUint16(26, fname.length, true);
  const central = new DataView(new ArrayBuffer(46));
  central.setUint32(0, 0x02014b50, true);
  central.setUint16(4, 20, true);
  central.setUint16(6, 20, true);
  central.setUint16(8, 0x0800, true);
  central.setUint32(16, crc, true);
  central.setUint32(20, data.length, true);
  central.setUint32(24, data.length, true);
  central.setUint16(28, fname.length, true);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, 1, true);
  end.setUint16(10, 1, true);
  end.setUint32(12, 46 + fname.length, true);
  end.setUint32(16, 30 + fname.length + data.length, true);
  const parts = [new Uint8Array(local.buffer), fname, data, new Uint8Array(central.buffer), fname, new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** Downloads "<AOI> turbines 3D.kmz" ("<AOI> <layout> turbines 3D.kmz" with several layouts); false when the AOI has no turbines. */
export function downloadTurbinesKmz(aoiName: string): boolean {
  const t = aoiTurbines();
  if (!t?.turbines.length) return false;
  const facing = `Rotors face the wind from the ${COMPASS[Math.round(t.windFromDeg / 45) % 8]}.${t.defaultSize ? ' Turbine size: the app’s default, not one stated for this AOI.' : ''}`;
  const name = [aoiName, layoutName()].filter(Boolean).join(' ');
  const kml = turbinesKml(`${name} turbines (3D)`, t.turbines, t.model, t.windFromDeg, facing);
  const blob = new Blob([storedZip('doc.kml', new TextEncoder().encode(kml)) as BlobPart], { type: 'application/vnd.google-earth.kmz' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim()} turbines 3D.kmz`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}
