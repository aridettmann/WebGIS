// The legend's Landowners block: "Colour by: Owner · Title status · Contact status" (three ways of colouring the same
// properties) and the key of the one chosen. Owner keys list each owner group in its fill colour (as on the map).
import { useMemo, type ReactElement } from 'react';
import { CONTACT_COLOURS } from '@webgis/geometry/titles';
import { sectionsOf, useStore } from '../state/store';
import { Swatch } from '../ui/Swatch';
import { landownerActions, useLandowners, type ColourBy } from './landownerActions';
import { TITLE_COLOURS, UNKNOWN_OWNER, ownerGroups } from './landownerMap';
import { PICK_COLOURS } from './getTitlesPick';

const CHOICES: { id: ColourBy; label: string }[] = [
  { id: 'owner', label: 'Owner' },
  { id: 'title', label: 'Title status' },
  { id: 'contact', label: 'Contact status' },
];

export function LandownerLegend(): ReactElement | null {
  const on = useStore((s) => !s.editor && sectionsOf(s.openAoi).includes('landowners'));
  const data = useLandowners((s) => s.data);
  const colourBy = useLandowners((s) => s.colourBy);
  const picking = useLandowners((s) => s.getTitles !== null);
  const groups = useMemo(() => ownerGroups(data), [data]);
  if (!on || !data) return null;
  // Get titles open: the map is the picker, so the key is the picker's (getTitlesPick.ts).
  const rows = picking
    ? Object.entries(PICK_COLOURS).map(([k, v]) => ({ key: k, color: v.color, label: v.label, area: true }))
    : colourBy === 'owner'
      ? [
          ...groups.map((g) => ({ key: g.key, color: g.color, label: `${g.names.join(' & ')}${g.basis === 'user-confirmed' ? ' (not registry-verified)' : ''}`, area: true })),
          ...(data.properties.some((p) => !p.owners.owners.length) ? [{ key: '__unknown', color: UNKNOWN_OWNER, label: 'Owner not known yet', area: true }] : []),
        ]
      : colourBy === 'title'
        ? Object.entries(TITLE_COLOURS).map(([k, v]) => ({ key: k, color: v.color, label: v.label, area: true }))
        : Object.entries(CONTACT_COLOURS).map(([k, v]) => ({ key: k, color: v.color, label: v.label, area: true }));
  return (
    <section className="legend__section">
      <h3 className="legend__heading">Landowners</h3>
      {!picking && (
        <div className="landowners__colourby" role="radiogroup" aria-label="Colour the properties by">
          <span>Colour by:</span>
          {CHOICES.map((c) => (
            <button key={c.id} role="radio" aria-checked={colourBy === c.id} className={`chip${colourBy === c.id ? ' is-active' : ''}`} onClick={() => landownerActions.setColourBy(c.id)}>
              {c.label}
            </button>
          ))}
        </div>
      )}
      {rows.map((r) => (
        <div key={r.key} className="legend-row is-indented">
          <Swatch kind={r.area ? 'area' : 'line'} color={r.color} />
          <span className="legend-row__label">{r.label}</span>
        </div>
      ))}
      {colourBy === 'owner' && !rows.length && <p className="legend__empty">No owners known yet.</p>}
    </section>
  );
}
