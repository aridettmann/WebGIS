// Where the proposed substation's card goes (owner QA, 30 Nov 2026): it sat on the substation's middle, covering half
// the footprint and the Identify / Measure bar, and ran off the bottom of the screen. Now it stands beside the
// footprint (right, or left when there is no room), below the map's top bar, and no taller than the room left (it
// scrolls inside). Pure screen maths, so it can be tested without a map.

export interface ScreenBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface CardPlace {
  /** The screen point the card is pinned to. */
  x: number;
  y: number;
  /** Which corner of the card sits on that point (MapLibre popup anchor). */
  anchor: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  /** The card's greatest height (px); taller content scrolls inside. */
  maxHeight: number;
}

/** Room kept at the top for the search box and the Identify / Measure bar. */
export const CARD_TOP_ROOM = 100;
const BOTTOM_ROOM = 16;
const GAP = 12;
/** Below this much room under the footprint's top, the card hangs up from its bottom instead. */
const MIN_HEIGHT = 260;

/** `view.left`: where the map is not under the side panel. */
export function cardBeside(box: ScreenBox, view: { width: number; height: number; left?: number }, cardWidth = 340): CardPlace {
  const right = box.right + GAP + cardWidth <= view.width || box.left - GAP - cardWidth < (view.left ?? 0);
  const x = right ? Math.max(0, box.right + GAP) : box.left - GAP;
  const side = right ? 'left' : 'right';
  const top = Math.min(Math.max(box.top, CARD_TOP_ROOM), view.height - BOTTOM_ROOM);
  const below = view.height - BOTTOM_ROOM - top;
  if (below >= MIN_HEIGHT) return { x, y: top, anchor: `top-${side}`, maxHeight: below };
  // Low on the screen: the card hangs up from the footprint's bottom instead (never into the top bar).
  const y = Math.min(Math.max(box.bottom, CARD_TOP_ROOM + MIN_HEIGHT), view.height - BOTTOM_ROOM);
  return { x, y, anchor: `bottom-${side}`, maxHeight: Math.max(80, y - CARD_TOP_ROOM) };
}
