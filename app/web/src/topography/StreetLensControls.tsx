// Topography's "Street View lens" tick box (3D view): eye level at Street View's camera height with its default field
// of view, the current view in Street View's numbers (heading, pitch, field of view) and a button that opens Google
// Maps' Street View at this spot turned the same way, for side-by-side screenshots. Preliminary prospecting only.
import type { ReactElement } from 'react';
import { SV_CAMERA_HEIGHT_M, SV_DEFAULT_HFOV_DEG, lensReadout, streetLensActions, streetViewUrl, useStreetLens } from './streetLens';
import { useEyeMode } from './view3d';

export function StreetLensControls(): ReactElement {
  const { on, view } = useStreetLens();
  const atEye = useEyeMode((s) => s.at);
  return (
    <div className="topo__lens">
      <label className="editor__check" title={`Look as Street View does: the camera ${SV_CAMERA_HEIGHT_M} m above the ground (a Street View car's camera, about) and ${SV_DEFAULT_HFOV_DEG}° across the screen (Street View's default)`}>
        <input type="checkbox" className="checkbox" checked={on} onChange={(e) => streetLensActions.set(e.target.checked)} />
        Street View lens
      </label>
      {on && view && (
        <>
          <span className="dwellings__muted">
            Street View {lensReadout(view)}
            {atEye ? `; camera ${SV_CAMERA_HEIGHT_M} m above the ground.` : '. Go down to eye level to compare like for like.'}
          </span>
          <button
            className="button button--small"
            onClick={() => window.open(streetViewUrl(view), '_blank', 'noopener,noreferrer')}
            title="Opens Google Maps in a new tab with Street View nearest this spot, turned, tilted and zoomed the same. Google is sent only this spot and the view. Its photo may be some way off, taken from a car roof on the nearest road, and of a different date."
          >
            Open this view in Google Street View
          </button>
        </>
      )}
    </div>
  );
}
