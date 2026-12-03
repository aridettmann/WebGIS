// One AOI in a list: optional tick box, colour, name (click to open), facts, and a bin to abandon it.
import { useState, type ReactElement } from 'react';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Icon } from '../ui/icons';
import { Swatch } from '../ui/Swatch';
import { aoiActions } from './aoiActions';
import type { AoiSummary } from './types';

export const formatHa = (ha: number | null | undefined): string =>
  ha == null ? '' : `${ha.toLocaleString('en-AU', { maximumFractionDigits: ha < 100 ? 1 : 0 })} ha`;

/** "31 properties" with * when the AOI also has other land. */
export function propertyText(count: number | null | undefined, hasOtherLand?: boolean): string {
  if (count == null) return '';
  return `${count.toLocaleString('en-AU')} ${count === 1 ? 'property' : 'properties'}${hasOtherLand ? '*' : ''}`;
}

interface Props {
  aoi: AoiSummary;
  /** Left padding, to line up with layer rows in the tree. */
  indent?: number;
  /** Tick box state; absent where the list has no tick boxes. */
  visible?: boolean;
  /** Show area and property count under the name. */
  details?: boolean;
  /** Dimmed because the AOI group is switched off. */
  dimmed?: boolean;
}

export function AoiRow({ aoi, indent, visible, details, dimmed }: Props): ReactElement {
  const [confirming, setConfirming] = useState(false);
  const derived = aoi.active?.derived;
  const facts = [formatHa(derived?.areaHa), propertyText(derived?.propertyCount, derived?.hasOtherLand)].filter(Boolean).join(' · ');

  return (
    <>
      <div
        className={`layer-row aoi-row${dimmed ? ' is-group-hidden' : ''}`}
        style={indent !== undefined ? { paddingLeft: indent } : undefined}
        onMouseEnter={() => aoiActions.setHover(aoi.id)}
        onMouseLeave={() => aoiActions.setHover(null)}
      >
        {visible !== undefined && (
          <input
            type="checkbox"
            className="checkbox"
            aria-label={`Show ${aoi.name} on the map`}
            checked={visible}
            onChange={(e) => aoiActions.setVisible(aoi.id, e.target.checked)}
          />
        )}
        <Swatch kind="area" color={aoi.color} />
        <span className="aoi-row__text">
          <button className="aoi-row__name" title="Open this AOI" onClick={() => aoiActions.open(aoi.id)}>
            {aoi.name}
          </button>
          {details && facts && <span className="aoi-row__facts">{facts}</span>}
        </span>
        <button
          className="icon-button aoi-row__bin"
          aria-label={`Abandon ${aoi.name}`}
          title="Abandon this AOI (it can be restored)"
          onClick={() => setConfirming(true)}
        >
          <Icon name="bin" size={15} />
        </button>
      </div>
      {confirming && (
        <ConfirmDialog
          title={`Abandon ${aoi.name}?`}
          message="It moves to Abandoned AOIs. Nothing is deleted and you can restore it at any time."
          confirmLabel="Abandon"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void aoiActions.setAbandoned(aoi.id, true);
          }}
        />
      )}
    </>
  );
}
