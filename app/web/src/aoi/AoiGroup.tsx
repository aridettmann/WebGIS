// The AOI's group in the Layers list: one row per AOI with a tick box, in number order.
import type { ReactElement } from 'react';
import { AOI_GROUP_ID } from '../catalog/tree';
import { useStore } from '../state/store';
import type { GroupCheck } from '../state/view';
import { aoiActions } from './aoiActions';
import { AoiRow } from './AoiRow';

/** Stable empty list: a selector must not return a new array on every call. */
const NONE: string[] = [];

const useLiveAois = () => {
  const aois = useStore((s) => s.aois);
  return (aois ?? []).filter((a) => !a.abandoned);
};

/** Group tick box: hides/restores the ticked AOIs; with none ticked it ticks them all. */
export function useAoiGroup(): { check: GroupCheck; shownCount: number; toggle: () => void } {
  const live = useLiveAois();
  const hidden = useStore((s) => s.view.aoisHidden ?? NONE);
  const groupOff = useStore((s) => s.view.groupsOff.includes(AOI_GROUP_ID));
  const ticked = live.filter((a) => !hidden.includes(a.id)).length;
  // Same rule as layer groups: the box is a master switch over the ticked AOIs (ticked when on and any is ticked).
  const check: GroupCheck = live.length === 0 ? 'empty' : ticked === 0 || groupOff ? 'off' : 'on';
  return { check, shownCount: groupOff ? 0 : ticked, toggle: aoiActions.toggleGroup };
}

export function AoiGroupRows({ indent }: { indent: number }): ReactElement {
  const live = useLiveAois();
  const loaded = useStore((s) => s.aois !== null);
  const error = useStore((s) => s.aoisError);
  const hidden = useStore((s) => s.view.aoisHidden ?? NONE);
  const groupOff = useStore((s) => s.view.groupsOff.includes(AOI_GROUP_ID));

  if (error) return <p className="group__empty" style={{ paddingLeft: indent }}>{error}</p>;
  if (!loaded) return <p className="group__empty" style={{ paddingLeft: indent }}>Loading AOIs…</p>;
  if (live.length === 0) return <p className="group__empty" style={{ paddingLeft: indent }}>No AOIs yet.</p>;
  return (
    <>
      {live.map((aoi) => (
        <AoiRow key={aoi.id} aoi={aoi} indent={indent} visible={!hidden.includes(aoi.id)} dimmed={groupOff} />
      ))}
    </>
  );
}
