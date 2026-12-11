// Small symbol that matches how a layer or legend row is drawn on the map.
import type { CSSProperties, ReactElement } from 'react';
import { swatchOf, type Swatch as SwatchKind } from '../legend/legend';
import { baseColor } from '../map/layerSpecs';
import { STATION_BOLT, STATION_BOX, STATION_EDGE } from '../map/stationIcon';
import { GLYPHS, SITE_BOX, TURBINE_PATH } from '../map/siteIcons';
import type { LayerStyle } from '../catalog/types';
import type { ResolvedLayer } from '../state/view';

export function Swatch({ kind, color, paint }: { kind: SwatchKind; color: string; paint?: string }): ReactElement {
  if (kind === 'station') {
    // The same badge as on the map (map/stationIcon.ts).
    return (
      <svg className="swatch swatch--station" viewBox={`0 0 ${STATION_BOX} ${STATION_BOX}`} aria-hidden="true">
        <circle cx="16" cy="16" r="13.6" fill="#ffffff" stroke={STATION_EDGE} strokeWidth="2.6" />
        <path d={STATION_BOLT} fill={color} stroke={color} strokeWidth="0.8" strokeLinejoin="round" />
      </svg>
    );
  }
  if (kind === 'turbine') {
    return (
      <svg className="swatch swatch--icon" viewBox={`0 0 ${SITE_BOX} ${SITE_BOX}`} aria-hidden="true">
        <path d={TURBINE_PATH} fill={color} stroke="#1b1f24" strokeWidth="2.4" strokeLinejoin="round" paintOrder="stroke" />
      </svg>
    );
  }
  const style = { '--swatch': color, ...(paint ? { background: paint } : {}) } as CSSProperties;
  return <span className={`swatch swatch--${kind}`} style={style} aria-hidden="true" />;
}

/** The swatch for a layer row: its colour, or a strip of its category or ramp colours. */
export function LayerSwatch({ r }: { r: ResolvedLayer }): ReactElement {
  const style = r.layer.style;
  if (style?.symbol === 'turbine') return <Swatch kind="turbine" color={baseColor(r)} />;
  if (style?.marker) {
    // The same badge as on the map (map/siteIcons.ts).
    return (
      <svg className="swatch swatch--icon" viewBox={`0 0 ${SITE_BOX} ${SITE_BOX}`} aria-hidden="true">
        <circle cx="16" cy="16" r="15" fill={baseColor(r)} />
        <path d={GLYPHS[style.marker.glyph]} fill="#1b1f24" />
      </svg>
    );
  }
  const recoloured = r.color !== style?.color;
  const colors = style?.categories?.values.map((c) => c.color) ?? r.layer.legend?.stops.filter((_, i, all) => i % Math.ceil(all.length / 6) === 0).map(([, c]) => c) ?? (recoloured ? undefined : rampColors(style?.ramp));
  const paint = colors && colors.length > 1 ? `linear-gradient(90deg, ${spread(colors.slice(0, 6))})` : undefined;
  return <Swatch kind={swatchOf(r.layer)} color={baseColor(r)} paint={paint} />;
}

function rampColors(ramp: LayerStyle['ramp']): string[] | undefined {
  if (!ramp) return undefined;
  return Array.isArray(ramp) ? ramp : ramp.stops.map(([, c]) => c);
}

/** Hard colour stops so a category strip shows distinct bands. */
function spread(colors: string[]): string {
  const step = 100 / colors.length;
  return colors.map((c, i) => `${c} ${i * step}% ${(i + 1) * step}%`).join(', ');
}
