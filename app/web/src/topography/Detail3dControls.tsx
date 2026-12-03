// Topography's "High detail" tick box (3D view, owner 30 Nov 2026): sharper imagery and ground further out, for more
// tiles and memory. Off (Normal) unless ticked; remembered in this browser only (view3dDetail).
import type { ReactElement } from 'react';
import { setDetail3d, useDetail3d } from './view3dDetail';

export function Detail3dControls(): ReactElement {
  const high = useDetail3d((s) => s.level === 'high');
  return (
    <label className="editor__check" title="Loads sharper imagery and ground further into the distance. It uses more memory and downloads more imagery tiles; untick it if the page gets slow.">
      <input type="checkbox" className="checkbox" checked={high} onChange={(e) => setDetail3d(e.target.checked ? 'high' : 'normal')} />
      High detail (uses more memory)
    </label>
  );
}
