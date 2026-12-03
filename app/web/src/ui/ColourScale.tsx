// A raster map's colour scale (wind maps): a vertical colour bar, high values at the top, with the values written
// beside it (half units for wind speed) and a short note (for example "units not stated in the source").
import type { CSSProperties, ReactElement } from 'react';
import type { RasterLegend } from '../catalog/types';

const ROW_PX = 13;

/** Digits for a scale's labels: speeds 0.5 apart -> 1, shear 0.05 apart -> 2, percentile breaks -> 2. */
export function tickText(value: number, ticks: readonly number[], index: number): string {
  const step = ticks.length > 1 ? Math.abs(ticks[1]! - ticks[0]!) : 1;
  const digits = step >= 0.5 ? 1 : 2;
  const text = value.toLocaleString('en-AU', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return index === 0 ? `≤ ${text}` : index === ticks.length - 1 ? `${text}+` : text;
}

/** CSS gradient along the stops, positioned by stop index (so a percentile scale spreads its colours evenly); a banded
 * scale as equal solid bands. */
export function scaleGradient(legend: Pick<RasterLegend, 'stops' | 'stepped'>): string {
  if (legend.stepped) {
    const k = legend.stops.length;
    const pc = (i: number): string => `${((i / k) * 100).toFixed(2)}%`;
    return `linear-gradient(0deg, ${legend.stops.map(([, c], i) => `${c} ${pc(i)} ${pc(i + 1)}`).join(', ')})`;
  }
  const n = legend.stops.length - 1;
  return `linear-gradient(0deg, ${legend.stops.map(([, c], i) => `${c} ${((i / n) * 100).toFixed(2)}%`).join(', ')})`;
}

/** Where a tick sits along the bar (0 bottom, 1 top), by its position among the stops (banded: at the lower edge of
 * the band starting at the value). */
function tickPosition(value: number, stops: [number, string][], stepped = false): number {
  if (stepped) {
    let i = 0;
    while (i + 1 < stops.length && stops[i + 1]![0] <= value) i++;
    return i / stops.length;
  }
  const n = stops.length - 1;
  if (value <= stops[0]![0]) return 0;
  for (let i = 0; i < n; i++) {
    const [a] = stops[i]!;
    const [b] = stops[i + 1]!;
    if (value <= b) return (i + (b === a ? 0 : (value - a) / (b - a))) / n;
  }
  return 1;
}

export function ColourScale({ legend, units }: { legend: RasterLegend; units?: string }): ReactElement {
  const height = Math.max(60, (legend.ticks.length - 1) * ROW_PX);
  return (
    <div className="colour-scale">
      <div className="colour-scale__body" style={{ height } as CSSProperties}>
        <span className="colour-scale__bar" style={{ background: scaleGradient(legend) }} aria-hidden="true" />
        <span className="colour-scale__ticks">
          {legend.ticks.map((t, i) => (
            <span key={i} className="colour-scale__tick" style={{ bottom: `${tickPosition(t, legend.stops, legend.stepped) * 100}%` }}>
              {tickText(t, legend.ticks, i)}
            </span>
          ))}
        </span>
      </div>
      {(units || legend.note) && <p className="colour-scale__note">{units ? `Values: ${units}.` : legend.note}</p>}
    </div>
  );
}
