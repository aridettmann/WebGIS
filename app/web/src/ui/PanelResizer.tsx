// The left panel's right edge: drag it to make the panel wider or narrower (owner, 24 Nov 2026); double-click puts the
// normal width back. The width is this browser's own (remembered), and everything beside the panel follows it.
import { useEffect, useState, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react';

export const PANEL_NORMAL = 320;
export const PANEL_MIN = 280;
const PANEL_MAX = 760;
/** Map kept visible beside the panel. */
const MAP_MIN = 320;
const KEY = 'webgis.panelWidth';

export const clampPanel = (width: number, windowWidth: number): number =>
  Math.round(Math.max(PANEL_MIN, Math.min(width, PANEL_MAX, Math.max(PANEL_MIN, windowWidth - MAP_MIN))));

function remembered(): number {
  try {
    const w = Number(localStorage.getItem(KEY));
    return Number.isFinite(w) && w > 0 ? w : PANEL_NORMAL;
  } catch {
    return PANEL_NORMAL;
  }
}

function remember(width: number): void {
  try {
    if (width === PANEL_NORMAL) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(width));
  } catch {
    // private window or blocked storage: the width lasts for this page only
  }
}

export function PanelResizer(): ReactElement {
  const [width, setWidth] = useState(remembered);
  const [drag, setDrag] = useState<{ x: number; width: number } | null>(null);
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  const shown = clampPanel(width, windowWidth);

  useEffect(() => {
    const onResize = (): void => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  useEffect(() => {
    document.documentElement.style.setProperty('--panel-width', `${shown}px`);
  }, [shown]);

  const set = (w: number): void => {
    const next = clampPanel(w, window.innerWidth);
    setWidth(next);
    remember(next);
  };
  const onDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ x: e.clientX, width: shown });
  };
  const onMove = (e: PointerEvent<HTMLDivElement>): void => {
    if (drag) setWidth(clampPanel(drag.width + e.clientX - drag.x, window.innerWidth));
  };
  const onUp = (): void => {
    if (!drag) return;
    setDrag(null);
    remember(shown);
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    set(shown + (e.key === 'ArrowRight' ? 20 : -20));
  };

  return (
    <div
      className={`panel__resizer${drag ? ' is-dragging' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Panel width"
      aria-valuenow={shown}
      aria-valuemin={PANEL_MIN}
      aria-valuemax={PANEL_MAX}
      tabIndex={0}
      title="Drag to make the panel wider or narrower. Double-click for the normal width."
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onDoubleClick={() => set(PANEL_NORMAL)}
      onKeyDown={onKeyDown}
    />
  );
}
