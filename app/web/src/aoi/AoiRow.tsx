// One AOI in a list: optional tick box, colour, name (click to open, right-click to rename), facts, and a bin to abandon it.
import { useState, type ReactElement } from 'react';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Icon } from '../ui/icons';
import { Swatch } from '../ui/Swatch';
import { NameBox, useRenameMenu } from '../ui/RenameMenu';
import { aoiActions } from './aoiActions';
import { renameActions } from './renameActions';
import { ownerText } from './aoiOwners';
import { AoiTypeIcon } from './AoiTypeUi';
import { ProjectBadge } from './ProjectUi';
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
  /** Show the owner's name in small grey text on the right (the AOIs list). */
  owner?: boolean;
  /** The AOI is in another state (its id): clicking opens that state's map with the AOI; no map highlight here. */
  elsewhere?: string | null;
  /** The state as a small tag ("VIC"), where the list mixes states (ACCIONA projects). */
  stateTag?: string;
}

export function AoiRow({ aoi, indent, visible, details, dimmed, owner, elsewhere, stateTag }: Props): ReactElement {
  const [confirming, setConfirming] = useState(false);
  const [renaming, setRenaming] = useState(false);
  /** The name takes the focus back after a rename from the keyboard. */
  const [refocus, setRefocus] = useState(false);
  const { on, menu } = useRenameMenu(aoi.abandoned ? null : () => setRenaming(true));
  const derived = aoi.active?.derived;
  const facts = [formatHa(derived?.areaHa), propertyText(derived?.propertyCount, derived?.hasOtherLand)].filter(Boolean).join(' · ');

  return (
    <>
      <div
        className={`layer-row aoi-row${aoi.project ? ' has-badge' : ''}${dimmed ? ' is-group-hidden' : ''}`}
        style={indent !== undefined ? { paddingLeft: indent } : undefined}
        data-aoi={aoi.id}
        onMouseEnter={elsewhere ? undefined : () => aoiActions.setHover(aoi.id)}
        onMouseLeave={elsewhere ? undefined : () => aoiActions.setHover(null)}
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
        {owner && aoi.type !== undefined && <AoiTypeIcon type={aoi.type} />}
        <span className="aoi-row__text">
          {renaming ? (
            <NameBox
              name={aoi.name}
              label="AOI name"
              save={(name) => renameActions.aoi(aoi.id, name)}
              onDone={(fromKey) => {
                setRefocus(fromKey);
                setRenaming(false);
              }}
            />
          ) : (
            <button
              className="aoi-row__name"
              title={`${elsewhere ? 'Open this AOI (opens its state’s map)' : 'Open this AOI'}. Right-click to rename.`}
              autoFocus={refocus}
              onClick={() => (elsewhere ? aoiActions.openInState(elsewhere, aoi.id) : void aoiActions.open(aoi.id))}
              {...on}
            >
              {aoi.name}
            </button>
          )}
          {menu}
          {details && facts && <span className="aoi-row__facts">{facts}</span>}
        </span>
        {owner && !renaming && aoi.owner !== undefined && (
          <span className={`aoi-row__owner${aoi.owner.name ? '' : ' is-none'}`} title="Owner">
            {ownerText(aoi.owner)}
          </span>
        )}
        <button
          className="icon-button aoi-row__bin"
          aria-label={`Abandon ${aoi.name}`}
          title="Abandon this AOI (it can be restored)"
          onClick={() => setConfirming(true)}
        >
          <Icon name="bin" size={15} />
        </button>
        {stateTag ? (
          <span className="aoi-row__project">
            <span className="aoi-row__state">{stateTag}</span>
            <ProjectBadge link={aoi.project} />
          </span>
        ) : (
          <ProjectBadge link={aoi.project} />
        )}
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
