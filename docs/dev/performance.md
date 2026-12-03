# Performance with the big layers, and the safeguards

Measured 2026-11-19 in the desktop app's browser pane (Chromium), production build, test server on
port 8802, window about 1366 × 768. The laptop was running a tile build (ogr2ogr) at the same time, so
absolute numbers are pessimistic and loading was slow (often 30–90 s to settle with all heavy layers).
"Long task" = main thread blocked ≥ 50 ms (PerformanceObserver `longtask`).

Heavy layers tested (tile file size): parcels 445 MB (from z11), native vegetation 273 MB, planning
overlays 148 MB, properties 83 MB, planning zones 81 MB, cultural heritage 67 MB, building buffers
54 MB, building points 51 MB, watercourses 42 MB, mining licences 29 MB. Most of these were marked
`built: false` in `catalog/layers.json` at the time (tile build in progress), so a copy of the
catalogue with them switched on was used for the test server.

## Before the safeguards

| Scenario | Worst long task | What caused it |
|---|---|---|
| One categorised heavy layer (planning zones/overlays, native vegetation, properties) zoomed out (z7–z10), legend open | 150–330 ms after every pan/zoom | `computePresence` (`queryRenderedFeatures` over the whole view, 15–40k features: 110–265 ms) + `updatePalettes` (50–140 ms), run on every `idle` |
| Same layers at z12–z14 | < 100 ms | small |
| All ten heavy layers, z8, legend open | 1.4 s after every pan/zoom | presence 1.1 s + palettes 0.27 s (206k rendered features) |
| All ten, z10 / z12 | 0.45–0.6 s / 0.35 s | presence + palettes |
| All ten, panning in short steps | 160–330 ms mid-gesture | `idle` fired in the pauses between steps and started the work above |
| All ten, hovering over features (z9) | 0.5 s every 2–3 s, once 5.4 s | Each new hover outline adds a filtered layer on the data source, MapLibre re-parses that source's tiles in the worker (2–3 s), then `idle` fires and presence + palettes run again on unchanged data. With that work disabled, the same hover test had **no** long tasks. |
| Parcels at z14 (Melbourne) | none in normal use | parcels has no categories, so presence never queried it; a whole-view query would cost 1.7 s (103k features) |
| First load of all ten heavy layers, zoomed out | 0.25–0.85 s, several times 2–8 s | MapLibre's own tile handling (not app code); the multi-second ones were seen in two runs and not again, while the laptop was busy; not attributed further |
| Hover lookup itself (`queryRenderedFeatures` at a point) | 1–3 ms | — |
| `/api/aois` (1.9 MB, 17 AOIs) | 67–93 ms once on load | JSON parse 14 ms; sending it to the map worker 93 ms. The response itself took 1.2 s on the server, which only delays the AOI outlines. Not a freeze risk. |

The freeze the owner saw could not be reproduced; nothing above is claimed as its cause. The most
likely freeze-shaped costs found are the idle work with several heavy layers on zoomed out (up to
1.4 s per pan) and the hover → re-parse → idle-work loop.

## After the safeguards

| Scenario | Worst long task | Notes |
|---|---|---|
| Background work, all ten heavy layers, z8–z10 | 50–120 ms per layer, one layer per task | `querySourceFeatures` once per layer (about 5× cheaper than querying the whole view); the shape-in-view check has a 1000-shape / 10 ms budget per layer |
| Same work at z9 vs the old way (same view) | 66 ms max (old: 606 ms for presence alone) | measured by running both directly |
| Repeat `idle` with nothing changed (e.g. after a hover outline) | 0 ms | skipped: signature of view + drawn layers unchanged |
| Pan/zoom during the work | — | the run is abandoned on `movestart` |

Frame-time measurements after the change could not be repeated: by then the pane's tab was in the
background (another worker's tab in front) and the browser paused its drawing (1–2 frames/s).

## Safeguards (code)

- **Heavy layers** (`safety/heavy.ts`): catalogue-driven. A layer's `heavy: true/false` wins, else
  `fileBytes ≥ 40 MB`. Layers without `fileBytes` count as light (the tile builder writes it).
- **Safe start** (`safety/crashMarker.ts`, `safety/startup.ts`): an entry in localStorage
  (`webgis.loading.v1`) while the page loads, refreshed every second, removed on the first map `idle`,
  on `pagehide`, and while the tab is hidden. An entry older than 5 s on the next start means that page
  froze: the heavy layers it would show are held off for the session (`safeOff` in the store; saved
  choices untouched) and a message offers "Restore my layers".
- **Stall watchdog** (`safety/watchdog.ts`, `safety/stallMonitor.ts`): one task ≥ 2 s, or long tasks
  adding up to ≥ 3.5 s within 6 s, or ≤ 4 frames/s for 4 s while the map moves with heavy layers drawn.
  Names the heaviest heavy layer drawn at the current zoom, once per layer per session, with
  "Turn off …" / "Keep it". Never turns anything off itself. Frame sampling only runs while moving.
- **Bounded background work** (`map/backgroundWork.ts`, `MapController.backgroundWork`): see above.
  `LayerSync.structure` counts changes that can change what is in view (layer added, shown/hidden,
  filter); colour-only changes do not trigger new work.
- **Graceful failure**: `ui/ErrorBoundary.tsx` around the map, side panel, map tools, legend and
  dialogs ("Reload" / "Reset to defaults"); MapLibre `error` events mark the layer row
  "Partly loaded"; `webglcontextlost`/`restored` show and clear a plain message; a failed layer
  update retries on the next `styledata` instead of breaking later updates.
- `__webgisPerf()` in the browser console lists recent long tasks and background-work timings.

## Not done / open

- Hover outlines still add a filtered layer on the data source, which makes MapLibre re-parse that
  source's tiles in the worker (2–3 s of worker time for a heavy source). It no longer triggers main
  thread work, but switching hover/click outlines to feature-state (needs feature ids) would remove it.
- `/api/aois` simplification: not needed for freezes by these measurements (see table).
