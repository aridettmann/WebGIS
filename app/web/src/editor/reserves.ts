// Queensland reserves are not AOI land (owner, 7 Dec 2026: "everything except reserves"). A lot whose tenure is
// Reserve stays on the map, greyed and hatched in the editor so it reads as not selectable, but a click cannot add it,
// "Use part of a property" cannot pick it and the server refuses to save it (app/server/src/layoutPieces.ts).
// Freehold, lease, state land and protected land stay selectable. The property tiles and the land index carry the
// lot's `flag` (tools/qld_land.py); Victorian properties have none, so nothing changes in Victoria.
// Preliminary prospecting information only.

/** The `flag` of a Queensland reserve lot in the property tiles and the land index. */
export const RESERVE_FLAG = 'reserve';

/** What a Queensland reserve is, in one line (the editor's About line and the tooltip). */
export const RESERVE_ABOUT =
  'A Queensland reserve is state land set aside for a community purpose and managed by a trustee, often the council: for example recreation, stock routes, water or cemeteries.';

/** The tooltip over a reserve in the editor. */
export const RESERVE_TOOLTIP = `Reserve: cannot be part of an AOI. ${RESERVE_ABOUT}`;

/** What a click on a reserve says. */
export const RESERVE_REFUSED = 'That lot is a reserve, so it cannot be part of an AOI. Freehold, lease, state land and protected land can be.';

export const isReserveFlag = (flag: unknown): boolean => typeof flag === 'string' && flag.trim().toLowerCase() === RESERVE_FLAG;

/**
 * Whether a click on a property may add it. A reserve may not be added; one already in the layout (an AOI saved
 * before this rule) may still be clicked to take it out.
 */
export const mayAdd = (flag: unknown, alreadyInLayout: boolean): boolean => alreadyInLayout || !isReserveFlag(flag);
